import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";

import { connect } from "@/db/connect";
import { notes } from "@/db/schema";
import { createNote, getNote } from "@/server/notes/notes";

import { OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

test.afterAll(() => pool.end());

test.describe("the editor", () => {
  test.use({ storageState: OWNER_STATE });

  test("saves what is typed a moment after typing stops, and a reload shows it", async ({ page }) => {
    // The editor adds its styles at run time. A content-security-policy refusal would be reported here.
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    const note = await createNote(db, {});
    await page.goto(`/studio/notes/${note.id}`);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(page.getByText("/notes/untitled")).toBeVisible();

    await page.getByLabel("Title").fill("Typed in the editor");
    await page.getByLabel("Summary").fill("A summary typed in the editor.");
    await page.getByLabel("Topic").fill("Editors");
    await page.getByLabel("Project").selectOption("Merge");
    await page.getByLabel("Text").fill("First paragraph.\n\nSecond paragraph.");

    // "About a second": the save starts 0.8 s after the last key.
    await expect(page.getByText(/^Saved at \d/)).toBeVisible({ timeout: 3000 });
    await expect(page.getByText("/notes/typed-in-the-editor")).toBeVisible();
    expect(await getNote(db, note.id)).toMatchObject({
      title: "Typed in the editor",
      summary: "A summary typed in the editor.",
      topic: "Editors",
      project: "Merge",
      body: "First paragraph.\n\nSecond paragraph.",
      slug: "typed-in-the-editor",
    });

    await page.reload();
    await expect(page.getByLabel("Title")).toHaveValue("Typed in the editor");
    await expect(page.getByLabel("Summary")).toHaveValue("A summary typed in the editor.");
    await expect(page.getByLabel("Topic")).toHaveValue("Editors");
    await expect(page.getByLabel("Project")).toHaveValue("Merge");
    await expect(page.getByLabel("Text")).toHaveText(/^First paragraph\.\s*Second paragraph\.$/);
    expect(problems).toEqual([]);
  });

  test("says the text is not saved yet while typing, and saves at once on Ctrl+S", async ({ page }) => {
    const note = await createNote(db, {});
    await page.goto(`/studio/notes/${note.id}`);

    await page.getByLabel("Text").fill("Saved by the keyboard.");
    await expect(page.getByText("Not saved yet")).toBeVisible();
    await page.keyboard.press("Control+s");

    await expect(page.getByText(/^Saved at \d/)).toBeVisible({ timeout: 700 });
    expect((await getNote(db, note.id))?.body).toBe("Saved by the keyboard.");
  });

  test("refuses a save from a stale tab, keeps that tab's text on screen and overwrites nothing", async ({ context }) => {
    const note = await createNote(db, { title: "Open in two tabs" });
    const first = await context.newPage();
    const second = await context.newPage();
    await first.goto(`/studio/notes/${note.id}`);
    await second.goto(`/studio/notes/${note.id}`);

    await first.getByLabel("Text").fill("Written in the first tab.");
    await expect(first.getByText(/^Saved at \d/)).toBeVisible();

    await second.getByLabel("Text").fill("Written in the second tab.");
    const problem = second.getByRole("main").getByRole("alert");
    await expect(problem).toContainText("changed somewhere else");
    await expect(problem).toContainText("Nothing was overwritten");
    await expect(second.getByText("Not saved", { exact: true })).toBeVisible();
    await expect(second.getByLabel("Text")).toHaveText("Written in the second tab.");

    // More typing in the stale tab still changes nothing.
    await second.getByLabel("Text").fill("Written in the second tab, again.");
    await second.waitForTimeout(1500);
    expect(await getNote(db, note.id)).toMatchObject({ body: "Written in the first tab.", version: 2 });

    await second.getByRole("button", { name: "Discard my text and load the saved version" }).click();
    await expect(second.getByLabel("Text")).toHaveText("Written in the first tab.");
    await expect(second.getByText("Saved", { exact: true })).toBeVisible();
  });

  test.describe("when a save cannot reach the site", () => {
    test.beforeEach(async ({ page }) => {
      const note = await createNote(db, { title: "Cannot be saved" });
      await page.goto(`/studio/notes/${note.id}`);
      // Saves are posted to the page's own address. Reads of it are left alone.
      await page.route("**/studio/notes/**", (route) =>
        route.request().method() === "POST" ? route.abort() : route.continue(),
      );
      await page.getByLabel("Text").fill("Text the site never received.");
      await expect(page.getByRole("main").getByRole("alert")).toContainText("did not reach the site");
    });

    test("the browser asks before the page is closed", async ({ page }) => {
      const asked = page.waitForEvent("dialog");
      await page.close({ runBeforeUnload: true });
      const dialog = await asked;
      expect(dialog.type()).toBe("beforeunload");
      // Dismissing is the "stay on the page" answer.
      await dialog.dismiss();

      await expect(page.getByLabel("Text")).toHaveText("Text the site never received.");
    });

    test("a link to another page asks first, and staying keeps the text", async ({ page }) => {
      const allNotes = page.getByRole("link", { name: "All notes" });

      let asked = page.waitForEvent("dialog");
      await allNotes.click();
      let dialog = await asked;
      expect(dialog.type()).toBe("confirm");
      expect(dialog.message()).toContain("not saved");
      await dialog.dismiss();
      await expect(page).toHaveURL(/\/studio\/notes\//);
      await expect(page.getByLabel("Text")).toHaveText("Text the site never received.");

      asked = page.waitForEvent("dialog");
      await allNotes.click();
      dialog = await asked;
      await dialog.accept();
      await expect(page).toHaveURL(/\/studio$/);
    });

    test("the text is saved when the site can be reached again", async ({ page }) => {
      await page.unroute("**/studio/notes/**");
      await page.getByRole("button", { name: "Try now" }).click();

      await expect(page.getByText(/^Saved at \d/)).toBeVisible();
      await expect(page.getByRole("main").getByRole("alert")).toBeEmpty();
    });
  });

  test("keeps text typed after the session ended, and saves it once signed in again", async ({ page, context }) => {
    const note = await createNote(db, { title: "Session ends" });
    await page.goto(`/studio/notes/${note.id}`);
    const session = await context.cookies();
    await context.clearCookies();

    await page.getByLabel("Text").fill("Typed while signed out.");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Your session has ended");
    await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
    await expect(page.getByLabel("Text")).toHaveText("Typed while signed out.");
    expect((await getNote(db, note.id))?.body).toBe("");

    await context.addCookies(session);
    await page.getByRole("button", { name: "Try now" }).click();
    await expect(page.getByText(/^Saved at \d/)).toBeVisible();
    expect((await getNote(db, note.id))?.body).toBe("Typed while signed out.");
  });

  test("leaves through a link without asking when everything is saved", async ({ page }) => {
    const note = await createNote(db, { title: "Saved before leaving" });
    await page.goto(`/studio/notes/${note.id}`);
    page.on("dialog", () => {
      throw new Error("nothing should be asked when the text is saved");
    });

    // Clicked before the pause is over: the editor saves first, then leaves.
    await page.getByLabel("Text").fill("Saved on the way out.");
    await page.getByRole("link", { name: "All notes" }).click();

    await expect(page).toHaveURL(/\/studio$/);
    expect((await getNote(db, note.id))?.body).toBe("Saved on the way out.");
  });

  test("saves on the way out when leaving by the back button, which no link guard sees", async ({ page }) => {
    const note = await createNote(db, { title: "Left by the back button" });
    await page.goto("/studio");
    await page.getByRole("link", { name: /Left by the back button/ }).click();
    await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));

    await page.getByLabel("Text").fill("Typed just before going back.");
    await page.goBack();

    await expect(page).toHaveURL(/\/studio$/);
    await expect.poll(async () => (await getNote(db, note.id))?.body).toBe("Typed just before going back.");
  });

  test("says a published note has unpublished changes only while its text differs from the public text", async ({ page }) => {
    const [sample] = await db.select({ id: notes.id }).from(notes).where(eq(notes.slug, "cite-the-page-or-dont-answer"));
    await page.goto(`/studio/notes/${sample.id}`);
    const bar = page.locator(".editor-bar");
    await expect(bar.getByText("Published", { exact: true })).toBeVisible();

    await page.getByRole("textbox", { name: "Text" }).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("x");
    await expect(bar.getByText("Unpublished changes")).toBeVisible();

    await page.keyboard.press("Backspace");
    await expect(bar.getByText("Published", { exact: true })).toBeVisible();
  });

  test.describe("the Markdown editor", () => {
    const body = async (id: Awaited<ReturnType<typeof createNote>>["id"]) => (await getNote(db, id))?.body;

    test("formats, undoes and redoes from the keyboard", async ({ page }) => {
      const note = await createNote(db, { title: "Keyboard only" });
      await page.goto(`/studio/notes/${note.id}`);
      const text = page.getByRole("textbox", { name: "Text" });

      await text.fill("strong");
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Control+b");
      await expect(text).toHaveText("**strong**");

      await page.keyboard.press("Control+z");
      await expect(text).toHaveText("strong");
      await page.keyboard.press("Control+y");
      await expect(text).toHaveText("**strong**");

      await page.keyboard.press("Control+a");
      await page.keyboard.press("Control+i");
      await expect(text).toHaveText("_**strong**_");

      await page.keyboard.press("Control+a");
      await page.keyboard.press("Control+k");
      await expect(text).toHaveText("[_**strong**_](url)");
      // The address is selected, so typing replaces it.
      await page.keyboard.type("https://example.com");
      await expect(text).toHaveText("[_**strong**_](https://example.com)");

      await expect.poll(() => body(note.id)).toBe("[_**strong**_](https://example.com)");
    });

    test("the buttons write a TL;DR, a margin note and a code sample", async ({ page }) => {
      const note = await createNote(db, { title: "Blocks from the buttons" });
      await page.goto(`/studio/notes/${note.id}`);
      const toolbar = page.getByRole("toolbar", { name: "Formatting" });
      const text = page.getByRole("textbox", { name: "Text" });

      await toolbar.getByRole("button", { name: "TL;DR" }).click();
      // The placeholder is selected and the editor has focus, so typing replaces it.
      await page.keyboard.type("Likes are requests.");
      await page.keyboard.press("Control+End");
      await toolbar.getByRole("button", { name: "Margin note" }).click();
      await page.keyboard.type("An aside.");
      await page.keyboard.press("Control+End");
      await toolbar.getByRole("button", { name: "Code" }).click();
      await page.keyboard.type("const one = 1;");
      await expect(text).toContainText("const one = 1;");

      await expect
        .poll(() => body(note.id))
        .toBe(":::tldr\nLikes are requests.\n:::\n\n:::aside\nAn aside.\n:::\n\n```ts\nconst one = 1;\n```\n");
    });

    test("the buttons work on the selection too", async ({ page }) => {
      const note = await createNote(db, { title: "Buttons on a selection" });
      await page.goto(`/studio/notes/${note.id}`);
      const toolbar = page.getByRole("toolbar", { name: "Formatting" });
      const text = page.getByRole("textbox", { name: "Text" });

      await text.fill("word");
      await page.keyboard.press("Control+a");
      await toolbar.getByRole("button", { name: "Bold" }).click();
      await expect(text).toHaveText("**word**");
      await toolbar.getByRole("button", { name: "Italic" }).click();
      await expect(text).toHaveText("**_word_**");
      await toolbar.getByRole("button", { name: "Link" }).click();
      await expect(text).toHaveText("**_[word](url)_**");
    });

    test("has a name, takes focus from its label, and lets the keyboard leave in both directions", async ({ page }) => {
      const note = await createNote(db, { title: "No keyboard trap" });
      await page.goto(`/studio/notes/${note.id}`);
      const text = page.getByRole("textbox", { name: "Text" });
      const insideEditor = () => page.evaluate(() => document.activeElement?.closest(".cm-editor") !== null);

      // Until the editor's script arrives the text is shown to read, with nothing to focus.
      await expect(text).toBeEditable();
      await page.getByText("Text", { exact: true }).click();
      await expect(text).toBeFocused();

      await page.keyboard.press("Shift+Tab");
      await expect(page.getByRole("button", { name: "Code" })).toBeFocused();

      await page.keyboard.press("Tab");
      await expect(text).toBeFocused();
      await page.keyboard.press("Tab");
      expect(await insideEditor()).toBe(false);
      // Tab moved on. It did not write a tab into the note, which still shows its placeholder.
      await expect(text).toHaveText("Write the note in Markdown.");
    });
  });
});
