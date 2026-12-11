import { type APIRequestContext, expect, test } from "@playwright/test";
import { inArray } from "drizzle-orm";

import { connect } from "@/db/connect";
import type { NoteId } from "@/db/ids";
import { notes } from "@/db/schema";
import { noteNumber } from "@/lib/note-format";
import { createNote, getNote, saveDraft } from "@/server/notes/notes";

import { OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

const stamp = Date.now();
const TITLE = `Fresh from the studio ${stamp}`;
const SLUG = `fresh-from-the-studio-${stamp}`;
const FIRST_SUMMARY = "The summary as first published.";
const SECOND_SUMMARY = "The summary as published the second time.";
/** Every public page that lists notes. Each names a note by its address. */
const LISTS = ["/", "/notes", "/feed.xml", "/sitemap.xml", "/llms.txt"];
/** The public pages that print a note's summary. */
const WITH_SUMMARY = [`/notes/${SLUG}`, `/notes/${SLUG}.md`, "/feed.xml", "/llms.txt"];
/** Success criterion 7: a change is public within five seconds, with no deploy. */
const SOON = { timeout: 5000 };

const created: NoteId[] = [];
let id: NoteId;

async function entryNumber(): Promise<number> {
  const no = (await getNote(db, id))?.no;
  if (no === null || no === undefined) throw new Error("The note has no entry number");
  return no;
}

async function bodies(request: APIRequestContext, paths: string[]) {
  return Promise.all(paths.map(async (path) => ({ path, body: await (await request.get(path)).text() })));
}

/*
  One note, taken through its whole public life in order: published, edited,
  published again, unpublished, published once more, moved, moved back and
  unpublished. The last step matters to the tests that run after these: it
  goes through the studio, which is what clears the note off the public pages.
*/
test.describe.configure({ mode: "serial" });

test.describe("publishing from the studio", () => {
  test.use({ storageState: OWNER_STATE });

  test.beforeAll(async () => {
    const note = await createNote(db, { title: TITLE });
    await saveDraft(db, {
      id: note.id,
      baseVersion: note.version,
      fields: { title: TITLE, summary: FIRST_SUMMARY, topic: null, project: null, body: "The body as first published." },
    });
    id = note.id;
    created.push(id);
  });

  test.afterAll(async () => {
    await db.delete(notes).where(inArray(notes.id, created));
    await pool.end();
  });

  test("a published note is on every public page within five seconds, with no deploy", async ({ page, request }) => {
    // Asked for while it is a draft: the framework stores that "not found", and publishing has to replace it.
    expect((await request.get(`/notes/${SLUG}`)).status()).toBe(404);
    expect((await request.get(`/notes/${SLUG}.md`)).status()).toBe(404);
    for (const { path, body } of await bodies(request, LISTS)) expect(body, path).not.toContain(SLUG);

    await page.goto(`/studio/notes/${id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });
    await expect(publishing).toContainText("Not public. Readers cannot see this note.");
    await publishing.getByRole("button", { name: "Publish", exact: true }).click();

    await expect(page.getByRole("status").filter({ hasText: "Published as No." })).toBeVisible();
    await expect(publishing).toContainText(`Public as No. ${noteNumber(await entryNumber())}. Readers see this text.`);
    await expect(page.getByText("State: Published")).toBeVisible();

    await expect(async () => {
      expect((await request.get(`/notes/${SLUG}`)).status()).toBe(200);
      expect((await request.get(`/notes/${SLUG}.md`)).status()).toBe(200);
      for (const { path, body } of await bodies(request, LISTS)) expect(body, path).toContain(SLUG);
      for (const { path, body } of await bodies(request, WITH_SUMMARY)) expect(body, path).toContain(FIRST_SUMMARY);
    }).toPass(SOON);

    // With a number, a note can be unpublished but no longer deleted.
    await expect(page.getByRole("button", { name: "Delete this draft" })).toHaveCount(0);
    await expect(publishing.getByRole("link", { name: /View on the site/ })).toHaveAttribute("href", `/notes/${SLUG}`);
  });

  test("editing a published note changes nothing readers see until it is published again", async ({ page, request }) => {
    const number = await entryNumber();
    await page.goto(`/studio/notes/${id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });

    await page.getByLabel("Summary").fill(SECOND_SUMMARY);
    await expect(page.getByText(/^Saved at \d/)).toBeVisible({ timeout: 3000 });
    await expect(page.getByText("State: Unpublished changes")).toBeVisible();
    await expect(publishing).toContainText("Readers see the text as it was last published, without your changes.");

    for (const { path, body } of await bodies(request, WITH_SUMMARY)) {
      expect(body, path).toContain(FIRST_SUMMARY);
      expect(body, path).not.toContain(SECOND_SUMMARY);
    }

    await publishing.getByRole("button", { name: "Publish changes" }).click();
    await expect(page.getByText("State: Published")).toBeVisible();

    await expect(async () => {
      for (const { path, body } of await bodies(request, WITH_SUMMARY)) {
        expect(body, path).toContain(SECOND_SUMMARY);
        expect(body, path).not.toContain(FIRST_SUMMARY);
      }
    }).toPass(SOON);
    expect(await entryNumber()).toBe(number);
    await expect(publishing).toContainText(`Public as No. ${noteNumber(number)}.`);
  });

  test("unpublishing asks first, takes the note off every public page, and keeps its number", async ({ page, request }) => {
    const number = await entryNumber();
    await page.goto(`/studio/notes/${id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });
    const unpublish = publishing.getByRole("button", { name: "Unpublish", exact: true });
    const question = page.getByRole("dialog", { name: /Take this note off the site/ });

    // The answer in focus is the one that changes nothing.
    await unpublish.click();
    await expect(question.getByRole("button", { name: "Keep it public" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(question).toBeHidden();
    await expect(unpublish).toBeFocused();
    expect((await request.get(`/notes/${SLUG}`)).status()).toBe(200);

    await unpublish.click();
    await question.getByRole("button", { name: "Unpublish it" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Unpublished." })).toBeVisible();
    await expect(page.getByText("State: Draft")).toBeVisible();
    await expect(publishing).toContainText(`Not public. It was No. ${noteNumber(number)}`);

    await expect(async () => {
      expect((await request.get(`/notes/${SLUG}`)).status()).toBe(404);
      expect((await request.get(`/notes/${SLUG}.md`)).status()).toBe(404);
      for (const { path, body } of await bodies(request, LISTS)) expect(body, path).not.toContain(SLUG);
    }).toPass(SOON);
    // It has had a number, so it still cannot be deleted.
    await expect(page.getByRole("button", { name: "Delete this draft" })).toHaveCount(0);

    await publishing.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(publishing).toContainText(`Public as No. ${noteNumber(number)}.`);
    await expect(async () => {
      expect((await request.get(`/notes/${SLUG}`)).status()).toBe(200);
      for (const { path, body } of await bodies(request, LISTS)) expect(body, path).toContain(SLUG);
    }).toPass(SOON);
  });

  test("a moved note leaves a permanent redirect at its old address", async ({ page, request }) => {
    const MOVED = `a-better-address-${stamp}`;
    const at = (path: string) => request.get(path, { maxRedirects: 0 });
    await page.goto(`/studio/notes/${id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });
    const change = publishing.getByRole("button", { name: "Change the address" });
    const field = publishing.getByLabel("New address");
    const save = publishing.getByRole("button", { name: "Save the address" });

    await change.click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(SLUG);

    // An address another note has is refused, and nothing moves.
    await field.fill("a-like-is-a-pull-request");
    await save.click();
    await expect(publishing.getByRole("alert").filter({ hasText: "Another note has that address" })).toBeVisible();
    expect((await getNote(db, id))?.slug).toBe(SLUG);

    // What is typed is tidied into an address.
    await field.fill(`A Better Address ${stamp}!`);
    await save.click();
    await expect(publishing.getByText(`/notes/${MOVED}`)).toBeVisible();
    await expect(change).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: "The old address sends readers to the new one." })).toBeVisible();

    await expect(async () => {
      const old = await at(`/notes/${SLUG}`);
      expect(old.status()).toBe(308);
      expect(old.headers().location).toBe(`/notes/${MOVED}`);
      const oldMarkdown = await at(`/notes/${SLUG}.md`);
      expect(oldMarkdown.status()).toBe(308);
      expect(oldMarkdown.headers().location).toBe(`/notes/${MOVED}.md`);
      expect((await at(`/notes/${MOVED}`)).status()).toBe(200);
      for (const { path, body } of await bodies(request, LISTS)) {
        expect(body, path).toContain(MOVED);
        expect(body, path).not.toContain(SLUG);
      }
    }).toPass(SOON);
    // Followed, the old address ends at the note.
    await page.goto(`/notes/${SLUG}`);
    await expect(page).toHaveURL(new RegExp(`/notes/${MOVED}$`));
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();

    // Moved back, the note is at its first address and the redirect that would loop is gone.
    await page.goto(`/studio/notes/${id}`);
    await change.click();
    await field.fill(SLUG);
    await save.click();
    await expect(publishing.getByText(`/notes/${SLUG}`)).toBeVisible();
    await expect(async () => {
      expect((await at(`/notes/${SLUG}`)).status()).toBe(200);
      const back = await at(`/notes/${MOVED}`);
      expect(back.status()).toBe(308);
      expect(back.headers().location).toBe(`/notes/${SLUG}`);
    }).toPass(SOON);

    // Unpublished, neither address leads anywhere: a redirect to a note nobody may read would only tell that it exists.
    await publishing.getByRole("button", { name: "Unpublish", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Unpublish it" }).click();
    await expect(page.getByText("State: Draft")).toBeVisible();
    await expect(async () => {
      expect((await at(`/notes/${SLUG}`)).status()).toBe(404);
      expect((await at(`/notes/${MOVED}`)).status()).toBe(404);
      for (const { path, body } of await bodies(request, LISTS)) expect(body, path).not.toContain(stamp.toString());
    }).toPass(SOON);
  });

  test("a note with fields missing is not published, and the page says which", async ({ page }) => {
    const empty = await createNote(db, { title: `Only a title ${stamp}` });
    created.push(empty.id);
    await page.goto(`/studio/notes/${empty.id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });

    await publishing.getByRole("button", { name: "Publish", exact: true }).click();

    await expect(publishing.getByRole("alert").filter({ hasText: "this one has no summary and no text" })).toBeVisible();
    await expect(page.getByText("State: Draft")).toBeVisible();
    expect(await getNote(db, empty.id)).toMatchObject({ no: null, state: "draft" });
    // Still a draft that was never public, so it can still be deleted.
    await expect(page.getByRole("button", { name: "Delete this draft" })).toBeVisible();
  });

  test("a draft's chosen address stops following its title", async ({ page }) => {
    const draft = await createNote(db, { title: `Working title ${stamp}` });
    created.push(draft.id);
    await page.goto(`/studio/notes/${draft.id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });
    await expect(page.getByText("address follows the title")).toBeVisible();

    await publishing.getByRole("button", { name: "Change the address" }).click();
    await expect(publishing.getByText("Nobody has seen the old address")).toBeVisible();
    await publishing.getByLabel("New address").fill(`chosen-${stamp}`);
    await publishing.getByRole("button", { name: "Save the address" }).click();
    await expect(publishing.getByText(`/notes/chosen-${stamp}`)).toBeVisible();
    await expect(page.getByText("address follows the title")).toHaveCount(0);

    await page.getByLabel("Title").fill(`A different title ${stamp}`);
    await expect(page.getByText(/^Saved at \d/)).toBeVisible({ timeout: 3000 });
    await expect(publishing.getByText(`/notes/chosen-${stamp}`)).toBeVisible();
    expect(await getNote(db, draft.id)).toMatchObject({ slug: `chosen-${stamp}`, title: `A different title ${stamp}` });
  });
});
