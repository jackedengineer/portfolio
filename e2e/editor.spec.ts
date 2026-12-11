import { expect, test } from "@playwright/test";

import { connect } from "@/db/connect";
import { createNote, getNote } from "@/server/notes/notes";

import { OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

test.afterAll(() => pool.end());

test.describe("the editor", () => {
  test.use({ storageState: OWNER_STATE });

  test("saves what is typed a moment after typing stops, and a reload shows it", async ({ page }) => {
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
    await expect(page.getByLabel("Text")).toHaveValue("First paragraph.\n\nSecond paragraph.");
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
    await expect(second.getByLabel("Text")).toHaveValue("Written in the second tab.");

    // More typing in the stale tab still changes nothing.
    await second.getByLabel("Text").fill("Written in the second tab, again.");
    await second.waitForTimeout(1500);
    expect(await getNote(db, note.id)).toMatchObject({ body: "Written in the first tab.", version: 2 });

    await second.getByRole("button", { name: "Discard my text and load the saved version" }).click();
    await expect(second.getByLabel("Text")).toHaveValue("Written in the first tab.");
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

      await expect(page.getByLabel("Text")).toHaveValue("Text the site never received.");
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
      await expect(page.getByLabel("Text")).toHaveValue("Text the site never received.");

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
    await expect(page.getByLabel("Text")).toHaveValue("Typed while signed out.");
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
});
