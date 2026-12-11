import { expect, type Page, test } from "@playwright/test";
import { eq } from "drizzle-orm";

import { connect } from "@/db/connect";
import type { NoteId } from "@/db/ids";
import { notes } from "@/db/schema";
import { createNote, getNote, listRevisions, saveDraft } from "@/server/notes/notes";
import type { DraftFields } from "@/server/notes/types";

import { OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

test.afterAll(() => pool.end());

const MINUTE = 60_000;
/** Long enough ago that a copy kept then never stops the next one from being kept. */
const START = Date.now() - 24 * 60 * MINUTE;
const at = (minutes: number) => new Date(START + minutes * MINUTE);

const text = (title: string, body: string): DraftFields => ({ title, summary: "", topic: null, project: null, body });
const FIRST = text("History, first", "## As it began\n\nThe **first** text.");
const SECOND = text("History, second", "The second text.");
const THIRD = text("History, third", "The third text.");

/**
 * A note saved three times. A save keeps the text it replaces, when the newest
 * copy is more than ten minutes old. The second save replaces FIRST with no
 * copy yet kept, and the third replaces SECOND eleven minutes later. So the
 * note holds THIRD, and its history holds SECOND and FIRST, each dated by the
 * save that replaced it.
 */
async function noteWithHistory(): Promise<{ id: NoteId; version: number }> {
  const note = await createNote(db, { title: "History" });
  let version = note.version;
  for (const [fields, minutes] of [[FIRST, 0], [SECOND, 1], [THIRD, 12]] as const) {
    const saved = await saveDraft(db, { id: note.id, baseVersion: version, fields, now: at(minutes) });
    if (!saved.ok) throw new Error(`The seed save was refused: ${saved.reason}`);
    version = saved.version;
  }
  return { id: note.id, version };
}

async function openHistory(page: Page, id: NoteId) {
  await page.goto(`/studio/notes/${id}`);
  // The fields are read-only until the page can react, so this is when its buttons work.
  await expect(page.getByLabel("Title")).toBeEditable();
  await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "History" }).click();
  return page.getByRole("region", { name: "History" });
}

test.describe("the history of a note", () => {
  test.use({ storageState: OWNER_STATE, viewport: { width: 1440, height: 900 } });

  test("lists every kept copy, newest first, with when and why it was kept", async ({ page }) => {
    const note = await noteWithHistory();
    const history = await openHistory(page, note.id);

    const rows = history.getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator("time")).toHaveAttribute("datetime", at(12).toISOString());
    await expect(rows.nth(1).locator("time")).toHaveAttribute("datetime", at(1).toISOString());
    await expect(rows.nth(0)).toContainText("Kept while writing");

    // The time is written the way this reader's own clock and language write it.
    const written = await page.evaluate(
      (iso) =>
        new Intl.DateTimeFormat(undefined, {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(iso)),
      at(12).toISOString(),
    );
    await expect(rows.nth(0).locator("time")).toHaveText(written);
  });

  test("says so when nothing has been kept yet", async ({ page }) => {
    const note = await createNote(db, { title: "No history yet" });
    const history = await openHistory(page, note.id);

    await expect(history).toContainText("Nothing has been kept yet");
    await expect(history.getByRole("listitem")).toHaveCount(0);
  });

  test("shows a chosen copy as the note read then, beside the text as it is now", async ({ page }) => {
    const note = await noteWithHistory();
    const history = await openHistory(page, note.id);

    await history.getByRole("listitem").nth(1).getByRole("button").click();

    const copy = history.getByRole("article");
    await expect(copy).toContainText("History, first");
    await expect(copy.getByRole("heading", { name: "As it began" })).toBeVisible();
    await expect(copy.locator("strong")).toHaveText("first");
    const chosen = history.getByRole("listitem").nth(1).getByRole("button");
    await expect(chosen).toHaveAttribute("aria-current", "true");
    // The chosen row is marked by more than its colour, which is too faint a difference to see for some.
    expect(await chosen.evaluate((row) => getComputedStyle(row).borderLeftWidth)).toBe("6px");
    // Looking changes nothing.
    await expect(page.getByLabel("Title")).toHaveValue("History, third");
    expect((await getNote(db, note.id))?.version).toBe(note.version);
  });

  test("marks the copy that readers see", async ({ page }) => {
    const [sample] = await db.select({ id: notes.id }).from(notes).where(eq(notes.slug, "price-the-question-before-you-run-it"));
    const history = await openHistory(page, sample.id);

    const published = history.getByRole("listitem").filter({ hasText: "Published" });
    await expect(published).toHaveCount(1);
    await expect(published).toContainText("Public now");
  });

  test("restores a copy, and keeps the text it replaced", async ({ page }) => {
    const note = await noteWithHistory();
    let history = await openHistory(page, note.id);

    await history.getByRole("listitem").nth(1).getByRole("button").click();
    await history.getByRole("button", { name: "Restore this copy" }).click();

    // The page loads again with the restored text in the editor.
    await expect(page.getByLabel("Title")).toHaveValue("History, first");
    await expect(page.getByRole("textbox", { name: "Text" })).toContainText("The **first** text.");
    await expect(page.locator(".save-status")).toHaveText("Saved");
    // The page was loaded again, so it says what happened: nothing else would.
    await expect(page.getByRole("status").filter({ hasText: "Restored the copy from" })).toContainText(
      "The text it replaced is in the history.",
    );

    const stored = await getNote(db, note.id);
    expect(stored).toMatchObject({ ...FIRST, version: note.version + 1 });
    const copies = await listRevisions(db, note.id);
    expect(copies.map((copy) => [copy.reason, copy.title])).toEqual([
      ["restore", "History, third"],
      ["autosave", "History, second"],
      ["autosave", "History, first"],
    ]);

    // And the replaced text can be read, and brought back, from the history.
    await expect(page.getByLabel("Title")).toBeEditable();
    await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "History" }).click();
    history = page.getByRole("region", { name: "History" });
    const kept = history.getByRole("listitem").first();
    await expect(kept).toContainText("Kept before a restore");
    await kept.getByRole("button").click();
    await expect(history.getByRole("article")).toContainText("The third text.");
  });

  test("restores nothing from a tab that has fallen behind, and says why", async ({ page }) => {
    const note = await noteWithHistory();
    const history = await openHistory(page, note.id);
    await history.getByRole("listitem").nth(1).getByRole("button").click();
    await expect(history.getByRole("article")).toBeVisible();

    // Meanwhile the note is saved from somewhere else.
    const elsewhere = text("Written elsewhere", "Text this tab has not seen.");
    const saved = await saveDraft(db, { id: note.id, baseVersion: note.version, fields: elsewhere });
    expect(saved.ok).toBe(true);

    await history.getByRole("button", { name: "Restore this copy" }).click();

    // Said beside the button that was pressed.
    await expect(history.getByRole("article").getByRole("alert")).toContainText(
      "changed somewhere else, so nothing was restored",
    );
    expect(await getNote(db, note.id)).toMatchObject({ ...elsewhere, version: note.version + 1 });
    expect((await listRevisions(db, note.id)).map((copy) => copy.reason)).not.toContain("restore");
  });

  test("restores nothing while typed text has not reached the site, so that text is not lost", async ({ page }) => {
    const note = await noteWithHistory();
    const history = await openHistory(page, note.id);
    await history.getByRole("listitem").nth(1).getByRole("button").click();
    await expect(history.getByRole("article")).toBeVisible();

    // Saves and restores are posted to the page's own address. Reads of it are left alone.
    await page.route("**/studio/notes/**", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await page.getByRole("textbox", { name: "Text" }).fill("Typed and not yet saved.");
    await history.getByRole("button", { name: "Restore this copy" }).click();

    await expect(history.getByRole("article").getByRole("alert")).toContainText("not saved, so nothing was restored");
    await expect(page.getByRole("textbox", { name: "Text" })).toHaveText("Typed and not yet saved.");
    expect(await getNote(db, note.id)).toMatchObject({ ...THIRD, version: note.version });
    await page.unroute("**/studio/notes/**");
  });

  test("takes the focus when it is opened, and gives it to the copy that is chosen", async ({ page }) => {
    const note = await noteWithHistory();
    const history = await openHistory(page, note.id);

    // On a wide screen the history is a whole form of Tabs after its button.
    await expect(history).toBeFocused();

    await history.getByRole("listitem").nth(1).getByRole("button").click();
    const copy = history.getByRole("article");
    await expect(copy).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(copy.getByRole("button", { name: "Restore this copy" })).toBeFocused();
  });

  test("offers to try again when the list cannot be loaded", async ({ page }) => {
    const note = await noteWithHistory();
    await page.goto(`/studio/notes/${note.id}`);
    await expect(page.getByLabel("Title")).toBeEditable();
    await page.route("**/studio/notes/**", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "History" }).click();
    const history = page.getByRole("region", { name: "History" });
    await expect(history.getByRole("alert").first()).toContainText("The history could not be loaded");

    await page.unroute("**/studio/notes/**");
    await history.getByRole("button", { name: "Try again" }).click();

    await expect(history.getByRole("listitem")).toHaveCount(2);
    await expect(history.getByRole("alert").first()).toBeEmpty();
  });

  test("a copy too heavy to draw is still listed, says so, and can be restored", async ({ page }) => {
    const heavy = text("Heavy", `${">".repeat(150)} nested too deep`);
    const note = await createNote(db, { title: "Heavy" });
    const first = await saveDraft(db, { id: note.id, baseVersion: note.version, fields: heavy, now: at(0) });
    if (!first.ok) throw new Error("seed");
    const second = await saveDraft(db, { id: note.id, baseVersion: first.version, fields: text("Light", "Light again."), now: at(1) });
    if (!second.ok) throw new Error("seed");
    const history = await openHistory(page, note.id);

    await history.getByRole("listitem").first().getByRole("button").click();
    const copy = history.getByRole("article");
    await expect(copy).toContainText("gave up on drawing this copy");

    await copy.getByRole("button", { name: "Restore this copy" }).click();
    await expect(page.getByLabel("Title")).toHaveValue("Heavy");
    expect((await getNote(db, note.id))?.body).toBe(heavy.body);
  });

  test.describe("below 1024 pixels", () => {
    test.use({ viewport: { width: 390, height: 800 } });

    test("the history takes its turn with the editor and the preview", async ({ page }) => {
      const note = await noteWithHistory();
      const history = await openHistory(page, note.id);
      const show = page.getByRole("group", { name: "Show" });

      await expect(history.getByRole("listitem")).toHaveCount(2);
      await expect(show.getByRole("button", { name: "History" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("textbox", { name: "Text" })).toBeHidden();
      await expect(page.getByRole("region", { name: "Preview" })).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await show.getByRole("button", { name: "Preview" }).click();
      await expect(page.getByRole("region", { name: "Preview" })).toContainText("The third text.");
      await expect(history).toHaveCount(0);

      await show.getByRole("button", { name: "Write" }).click();
      await expect(page.getByRole("textbox", { name: "Text" })).toBeVisible();
    });
  });
});
