import { expect, test } from "@playwright/test";
import { inArray } from "drizzle-orm";

import { connect } from "@/db/connect";
import type { NoteId } from "@/db/ids";
import { notes } from "@/db/schema";
import { createNote, saveDraft } from "@/server/notes/notes";

import { OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);
const created: NoteId[] = [];

test.use({ storageState: OWNER_STATE });
test.afterAll(async () => {
  await db.delete(notes).where(inArray(notes.id, created));
  await pool.end();
});

/*
  A public page that is being rebuilt when a change lands has already read
  the note as it was. It is stored when it finishes, which is after the cache
  was told to refresh, so it looks newer than the change it missed. Before the
  studio refreshed a second time, this test failed every run: the unpublished
  note stayed public.

  The second refresh comes six seconds after the change, so for those seconds
  the old page may still be served. This is the one case that misses the five
  seconds every other change is held to, and the test allows for it.

  The note's long code sample takes a few seconds to draw. That is what makes
  the rebuild slow enough to be caught mid-way every time.
*/
test("an unpublish that lands while the note's page is being rebuilt still takes it off the site", async ({ page, request }) => {
  const stamp = Date.now();
  const title = `Slow to draw ${stamp}`;
  const slug = `slow-to-draw-${stamp}`;
  const note = await createNote(db, { title });
  created.push(note.id);
  const body = `Text.\n\n\`\`\`ts\n${"const answer: number = 42;\n".repeat(4500)}\`\`\`\n`;
  await saveDraft(db, {
    id: note.id,
    baseVersion: 1,
    fields: { title, summary: "A summary.", topic: null, project: null, body },
  });

  await page.goto(`/studio/notes/${note.id}`);
  const publishing = page.getByRole("region", { name: "Publishing" });
  await publishing.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("State: Published")).toBeVisible({ timeout: 15_000 });

  // The question is open and one click from "yes" before the rebuild is asked for.
  await publishing.getByRole("button", { name: "Unpublish", exact: true }).click();
  const rebuild = request.get(`/notes/${slug}`);
  await page.waitForTimeout(200);
  await page.getByRole("dialog").getByRole("button", { name: "Unpublish it" }).click();
  await expect(page.getByText("State: Draft")).toBeVisible({ timeout: 15_000 });

  const unpublishedAt = Date.now();
  // The rebuild began while the note was public, so it may well answer with the note.
  await rebuild;

  await expect(async () => {
    expect((await request.get(`/notes/${slug}`)).status()).toBe(404);
    expect(await (await request.get("/notes")).text()).not.toContain(slug);
  }).toPass({ timeout: 10_000 });
  // Gone within the six seconds and the time one rebuild takes, counted from the change.
  expect(Date.now() - unpublishedAt).toBeLessThan(10_000);
});
