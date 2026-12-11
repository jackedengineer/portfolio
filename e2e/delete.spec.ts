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

  test("asks first, with the safe answer in focus, and deletes the note and its history only on a yes", async ({ page }) => {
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
    const question = page.getByRole("dialog", { name: /Delete this draft and its history/ });

    await remove.click();
    await expect(question).toContainText("cannot be undone");
    await expect(question.getByRole("button", { name: "Keep the draft" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(question).toBeHidden();
    // The focus goes back to where it was, not to the top of the page.
    await expect(remove).toBeFocused();

    await remove.click();
    await page.keyboard.press("Escape");
    await expect(question).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
    expect(await getNote(db, note.id)).toBeDefined();

    await remove.click();
    await question.getByRole("button", { name: "Delete it" }).click();

    await expect(page).toHaveURL(/\/studio$/);
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    expect(await getNote(db, note.id)).toBeUndefined();
  });

  /*
    Tab is not an indent key in the editor: it moves on, so that the keyboard
    can always leave. The next stop is this button. Someone who pressed Tab to
    indent a line and went on typing must not lose the draft to their next keys.
  */
  test("keys typed after a Tab that was meant to indent delete nothing", async ({ page }) => {
    const note = await createNote(db, { title: "Tabbed out of by mistake" });
    await page.goto(`/studio/notes/${note.id}`);
    const question = page.getByRole("dialog", { name: /Delete this draft and its history/ });
    await page.getByRole("textbox", { name: "Text" }).click();
    await page.keyboard.type("- a list item");

    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Delete this draft" })).toBeFocused();
    for (const key of ["Enter", "Space"]) {
      await page.keyboard.press(key);
      await expect(question).toBeVisible();
      await page.keyboard.press(key);
      await expect(question).toBeHidden();
    }

    await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
    expect(await getNote(db, note.id)).toBeDefined();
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

    // The browser's own "leave without saving?" would be a second question. None must be asked.
    const asked: string[] = [];
    page.on("dialog", (dialog) => {
      asked.push(dialog.type());
      void dialog.accept();
    });
    await page.getByRole("button", { name: "Delete this draft" }).click();
    await page.getByRole("button", { name: "Delete it" }).click();

    await expect(page).toHaveURL(/\/studio$/);
    expect(asked).toEqual([]);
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

      await page.getByRole("button", { name: "Delete this draft" }).click();
      await page.getByRole("button", { name: "Delete it" }).click();

      await expect(page.getByRole("main").getByRole("alert").filter({ hasText: "cannot be deleted" })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
      expect(await getNote(db, note.id)).toBeDefined();
    } finally {
      await db.delete(notes).where(eq(notes.id, note.id));
    }
  });
});
