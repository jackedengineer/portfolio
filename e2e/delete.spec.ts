import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";

import { connect } from "@/db/connect";
import { notes } from "@/db/schema";
import { createNote, getNote, saveDraft } from "@/server/notes/notes";

import { OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

test.afterAll(() => pool.end());

test.describe("deleting a draft", () => {
  test.use({ storageState: OWNER_STATE });

  test("asks first, and deletes the note and its history only on a yes", async ({ page }) => {
    const title = `Doomed draft ${Date.now()}`;
    const note = await createNote(db, { title });
    await saveDraft(db, {
      id: note.id,
      baseVersion: note.version,
      fields: { title, summary: "", topic: null, project: null, body: "Text with a kept copy." },
    });
    await page.goto(`/studio/notes/${note.id}`);
    await expect(page.getByLabel("Title")).toBeEditable();
    const remove = page.getByRole("button", { name: "Delete this draft" });

    // The question is asked inside the click, so it has to be answered while the click is still under way.
    const answer = (yes: boolean) =>
      page.waitForEvent("dialog").then(async (dialog) => {
        const asked = { type: dialog.type(), message: dialog.message() };
        await (yes ? dialog.accept() : dialog.dismiss());
        return asked;
      });

    let asked = answer(false);
    await remove.click();
    expect(await asked).toEqual({ type: "confirm", message: expect.stringContaining("cannot be undone") });
    await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
    expect(await getNote(db, note.id)).toBeDefined();

    asked = answer(true);
    await remove.click();
    await asked;

    await expect(page).toHaveURL(/\/studio$/);
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    expect(await getNote(db, note.id)).toBeUndefined();
  });

  test("deletes without a second question about unsaved text", async ({ page }) => {
    const note = await createNote(db, { title: "Doomed with unsaved text" });
    await page.goto(`/studio/notes/${note.id}`);
    // Saves are held back, so the typed text is still unsaved when the note is deleted.
    await page.route("**/studio/notes/**", async (route) => {
      const body = route.request().postData() ?? "";
      if (route.request().method() === "POST" && body.includes("Typed and then thrown away")) await route.abort();
      else await route.continue();
    });
    await page.getByRole("textbox", { name: "Text" }).fill("Typed and then thrown away.");

    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      void dialog.accept();
    });
    await page.getByRole("button", { name: "Delete this draft" }).click();

    await expect(page).toHaveURL(/\/studio$/);
    expect(dialogs).toEqual(["confirm"]);
    expect(await getNote(db, note.id)).toBeUndefined();
  });

  test("is not offered for a note that has been published", async ({ page }) => {
    const [sample] = await db.select({ id: notes.id }).from(notes).where(eq(notes.slug, "a-like-is-a-pull-request"));
    await page.goto(`/studio/notes/${sample.id}`);
    await expect(page.getByLabel("Title")).toBeEditable();

    await expect(page.getByRole("button", { name: "Delete this draft" })).toHaveCount(0);
  });

  test("refuses, and says why, when the note was published after this tab opened", async ({ page }) => {
    const note = await createNote(db, { title: "Published meanwhile" });
    try {
      await page.goto(`/studio/notes/${note.id}`);
      await expect(page.getByLabel("Title")).toBeEditable();
      // An entry number is what publishing gives a note, and what the rule looks at.
      await db.update(notes).set({ no: 9001 }).where(eq(notes.id, note.id));

      page.once("dialog", (dialog) => void dialog.accept());
      await page.getByRole("button", { name: "Delete this draft" }).click();

      await expect(page.getByRole("main").getByRole("alert").filter({ hasText: "cannot be deleted" })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
      expect(await getNote(db, note.id)).toBeDefined();
    } finally {
      await db.delete(notes).where(eq(notes.id, note.id));
    }
  });
});
