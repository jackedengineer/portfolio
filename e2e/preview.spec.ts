import { expect, type Page, test } from "@playwright/test";
import { eq } from "drizzle-orm";

import { connect } from "@/db/connect";
import { notes } from "@/db/schema";
import { createNote, getNote, saveDraft } from "@/server/notes/notes";

import { BLOG, OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

test.afterAll(() => pool.end());

const SAMPLE = "a-like-is-a-pull-request";
const bodyHtml = (page: Page) => page.locator(".note-body").evaluate((element) => element.innerHTML);

test.describe("the preview", () => {
  test.use({ storageState: OWNER_STATE, viewport: { width: 1440, height: 900 } });

  test("shows a note exactly as the public page does", async ({ page, context }) => {
    const [sample] = await db.select({ id: notes.id, body: notes.body }).from(notes).where(eq(notes.slug, SAMPLE));
    const reader = await context.newPage();
    await reader.goto(`${BLOG}/${SAMPLE}`);
    const published = await bodyHtml(reader);
    expect(published).toContain("note-tldr");

    await page.goto(`/studio/notes/${sample.id}`);
    expect(await bodyHtml(page)).toBe(published);

    // And again once the preview has been rendered by the action, not by the page.
    const text = page.getByRole("textbox", { name: "Text" });
    await text.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("x");
    await expect(page.getByRole("region", { name: "Preview" }).locator(".note-body")).toHaveAttribute("aria-busy", "false");
    await page.keyboard.press("Backspace");
    await expect.poll(() => bodyHtml(page)).toBe(published);
    // The sample is shared with later tests. The "x" may have been saved, so the test ends once the text is back.
    await expect(page.getByRole("main").getByText(/^Saved at \d/)).toBeVisible();
    expect((await getNote(db, sample.id))?.body).toBe(sample.body);
  });

  test("follows the text within about half a second of pausing", async ({ page }) => {
    const note = await createNote(db, { title: "Preview follows" });
    await page.goto(`/studio/notes/${note.id}`);
    const preview = page.getByRole("region", { name: "Preview" });

    await page.getByRole("textbox", { name: "Text" }).fill("## A fresh heading\n\nWith a **strong** word.");
    const typed = Date.now();
    await expect(preview.getByRole("heading", { name: "A fresh heading" })).toBeVisible({ timeout: 2000 });
    // 0.4 s of pause, then the round trip. Generous enough not to fail on a busy machine.
    expect(Date.now() - typed).toBeLessThan(1500);
    await expect(preview.locator("strong")).toHaveText("strong");

    await page.getByLabel("Title").fill("A new title");
    await expect(preview.getByText("A new title")).toBeVisible();
  });

  test("drops raw HTML and unsafe links, as the public page does", async ({ page }) => {
    const note = await createNote(db, { title: "Hostile text" });
    await page.goto(`/studio/notes/${note.id}`);
    const preview = page.getByRole("region", { name: "Preview" });

    await page
      .getByRole("textbox", { name: "Text" })
      .fill('Before <img src=x onerror="window.pwned = 1"> after.\n\n[a link](javascript:window.pwned=2)');
    await expect(preview.getByText("a link")).toBeVisible();

    expect(await preview.locator("img, script, [onerror]").count()).toBe(0);
    expect(await preview.locator("a").count()).toBe(0);
    expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();
  });

  test("a link in the preview opens beside the editor, not in place of it", async ({ page, context }) => {
    const note = await createNote(db, { title: "Links in the preview" });
    await page.goto(`/studio/notes/${note.id}`);
    await page.getByRole("textbox", { name: "Text" }).fill("Go to [the notes](/notes).");

    const opened = context.waitForEvent("page");
    await page.getByRole("region", { name: "Preview" }).getByRole("link", { name: "the notes" }).click();
    // "/notes" is the blog's old address for its list, so the new tab ends up there.
    await expect(await opened).toHaveURL(`${BLOG}/`);
    await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
  });

  test("a note whose text the site gives up on drawing still opens, says why, and recovers", async ({ page }) => {
    // Quotes inside quotes, 150 deep: more than any page can show.
    const heavy = `${">".repeat(150)} nested too deep`;
    const note = await createNote(db, { title: "Too heavy to draw" });
    const seeded = await saveDraft(db, {
      id: note.id,
      baseVersion: note.version,
      fields: { title: "Too heavy to draw", summary: "", topic: null, project: null, body: heavy },
    });
    expect(seeded.ok).toBe(true);

    await page.goto(`/studio/notes/${note.id}`);
    const text = page.getByRole("textbox", { name: "Text" });
    const preview = page.getByRole("region", { name: "Preview" });
    // The editor is the only place the text can be put right, so it has to open whatever the text is.
    await expect(text).toBeEditable();
    await expect(text).toContainText("nested too deep");
    await expect(preview.getByRole("status")).toContainText("The site gave up on drawing this text");

    await text.fill("Plain again.");
    await expect(preview.locator(".note-body")).toHaveText("Plain again.");
    await expect(preview.getByRole("status")).toBeEmpty();
  });

  test("asks for one drawing at a time, and the next one is of the newest text", async ({ page }) => {
    const note = await createNote(db, { title: "One drawing at a time" });
    await page.goto(`/studio/notes/${note.id}`);
    const text = page.getByRole("textbox", { name: "Text" });
    await expect(text).toBeEditable();

    // A drawing is asked for with the text alone. A save sends the other fields too.
    const asked: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/studio/notes/**", async (route) => {
      const sent = route.request().postData() ?? "";
      if (route.request().method() !== "POST" || !sent.includes('"body"') || sent.includes('"fields"')) {
        return route.continue();
      }
      asked.push(sent);
      // The first one is slow, as a long text is.
      if (asked.length === 1) await held;
      await route.continue();
    });

    await text.click();
    await page.keyboard.type("one");
    await expect.poll(() => asked.length).toBe(1);
    await page.keyboard.type(" two");
    await page.waitForTimeout(700);
    await page.keyboard.type(" three");
    await page.waitForTimeout(700);
    // Two more pauses in typing, and still only the one request on its way.
    expect(asked).toHaveLength(1);

    release();
    await expect(page.getByRole("region", { name: "Preview" }).locator(".note-body")).toHaveText("one two three");
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain("one two three");
  });

  test.describe("below 1024 pixels", () => {
    test.use({ viewport: { width: 1023, height: 800 } });

    test("the editor and the preview take turns", async ({ page }) => {
      const note = await createNote(db, { title: "One at a time" });
      await page.goto(`/studio/notes/${note.id}`);
      const text = page.getByRole("textbox", { name: "Text" });
      const preview = page.getByRole("region", { name: "Preview" });
      const show = page.getByRole("group", { name: "Show" });

      await expect(text).toBeVisible();
      await expect(preview).toBeHidden();
      await expect(show.getByRole("button", { name: "Write" })).toHaveAttribute("aria-pressed", "true");

      await text.fill("Typed before looking.");
      await show.getByRole("button", { name: "Preview" }).click();
      await expect(preview).toContainText("Typed before looking.");
      await expect(text).toBeHidden();

      // Going back finds the editor as it was left, undo history included.
      await show.getByRole("button", { name: "Write" }).click();
      await expect(text).toHaveText("Typed before looking.");
      await text.click();
      await page.keyboard.press("Control+z");
      await expect(text).not.toHaveText("Typed before looking.");
    });
  });

  test("at 1024 pixels and up both are on screen, and the only choice is what sits beside the editor", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    const note = await createNote(db, { title: "Side by side" });
    await page.goto(`/studio/notes/${note.id}`);
    const show = page.getByRole("group", { name: "Show" });

    await expect(page.getByRole("textbox", { name: "Text" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Preview" })).toBeVisible();
    await expect(show.getByRole("button", { name: "Preview" })).toHaveAttribute("aria-pressed", "true");
    await expect(show.getByRole("button", { name: "Write" })).toHaveCount(0);
  });
});

test.describe("margin notes on the public page", () => {
  const beside = async (page: Page) => {
    const aside = await page.locator(".note-body > .note-aside").first().boundingBox();
    const paragraph = await page.locator(".note-body > p").first().boundingBox();
    if (!aside || !paragraph) throw new Error("the sample note has no margin note or no paragraph");
    return aside.x >= paragraph.x + paragraph.width;
  };

  // The switch is within a pixel or two of 1024, depending on how the screen rounds the sheet's border.
  test("sit beside the text from 1024 pixels up, and in the flow on a narrower screen", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto(`${BLOG}/${SAMPLE}`);
    expect(await beside(page)).toBe(true);

    await page.setViewportSize({ width: 1000, height: 800 });
    expect(await beside(page)).toBe(false);
    await page.setViewportSize({ width: 390, height: 800 });
    expect(await beside(page)).toBe(false);
  });
});
