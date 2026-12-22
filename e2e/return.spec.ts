import { expect, type Page, type Request, test } from "@playwright/test";

import { connect } from "@/db/connect";
import { createNote, getNote, saveDraft } from "@/server/notes/notes";

import { OWNER_STATE } from "./data";

/*
  The framework takes a page down when it is left, and Back draws it again from
  the copy it first drew. The note's text and its saving live outside the page
  (src/components/studio/desk.ts), so an editor has to carry on correctly when
  it comes back: these tests leave a note and return.
*/

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

test.afterAll(() => pool.end());

const saved = (page: Page) => expect(page.getByRole("main").getByText(/^Saved at \d/)).toBeVisible();

/**
 * Gets the unsaved text stored once the site is back. The page also retries on
 * its own, and under load that retry can land first and take "Try now" away
 * mid-click, so either way counts. Pressing the button is tested in editor.spec.
 */
async function sendAgain(page: Page) {
  const tryNow = page.getByRole("button", { name: "Try now" });
  const actions = watchActions(page);
  try {
    await expect(async () => {
      if (await tryNow.isVisible()) await tryNow.click({ timeout: 1_000 });
      await expect(page.getByRole("main").getByText(/^Saved at \d/)).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  } catch (error) {
    // This has failed on CI and nowhere else, so a failure says all it can: what the page showed, and what it sent.
    throw new Error(`The text was not stored again. ${await describeSaving(page)} Server actions: ${actions.seen()}.`, {
      cause: error,
    });
  } finally {
    actions.stop();
  }
}

/** The server actions a page sends from now on, and how each ended, with the seconds since. */
function watchActions(page: Page) {
  const start = Date.now();
  const seen: string[] = [];
  const isAction = (request: Request) => request.method() === "POST" && request.headers()["next-action"] !== undefined;
  const say = (request: Request, what: string) => {
    const kind = request.postData()?.includes("baseVersion") ? "save" : "other";
    seen.push(`${((Date.now() - start) / 1000).toFixed(1)}s ${kind} ${what}`);
  };
  const sent = (request: Request) => isAction(request) && say(request, "sent");
  const answered = (request: Request) => isAction(request) && say(request, "answered");
  const failed = (request: Request) => isAction(request) && say(request, `failed (${request.failure()?.errorText})`);
  page.on("request", sent);
  page.on("requestfinished", answered);
  page.on("requestfailed", failed);
  return {
    seen: () => seen.join(", ") || "none",
    stop() {
      page.off("request", sent);
      page.off("requestfinished", answered);
      page.off("requestfailed", failed);
    },
  };
}

/** The save line, the problem notice and the address, as the page shows them now. */
async function describeSaving(page: Page): Promise<string> {
  const read = (value: Promise<string | null>) => value.catch(() => null);
  const line = page.locator(".save-status");
  const phase = await read(line.getAttribute("data-phase", { timeout: 1_000 }));
  const status = await read(line.textContent({ timeout: 1_000 }));
  const notice = await read(problems(page).first().textContent({ timeout: 1_000 }));
  const tryNow = await page.getByRole("button", { name: "Try now" }).isVisible();
  return [
    `The save line was ${phase === null ? "not there" : `"${status?.trim()}" (${phase})`}.`,
    `The notice was ${notice === null ? "not there" : `"${notice.trim()}"`}, and "Try now" was ${tryNow ? "" : "not "}shown.`,
    `The address was ${new URL(page.url()).pathname}.`,
  ].join(" ");
}
const problems = (page: Page) => page.getByRole("main").getByRole("alert").filter({ hasText: /\S/ });

async function writeAndLeave(page: Page, title: string) {
  const note = await createNote(db, { title });
  await page.goto(`/studio/notes/${note.id}`);
  const text = page.getByRole("textbox", { name: "Text" });
  await text.click();
  await page.keyboard.type("First sentence.");
  await saved(page);
  await page.keyboard.type(" Second sentence.");
  await saved(page);

  await page.getByRole("link", { name: "All notes" }).click();
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
  return note;
}

test.describe("coming back to a note", () => {
  test.use({ storageState: OWNER_STATE, viewport: { width: 1440, height: 900 } });

  test("by the Back button: the text is as it was left, and what is typed next is saved", async ({ page }) => {
    const note = await writeAndLeave(page, "Left and returned to by Back");

    await page.goBack();
    const text = page.getByRole("textbox", { name: "Text" });
    await expect(text).toHaveText("First sentence. Second sentence.");

    await text.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" Third sentence.");
    await saved(page);

    await expect(problems(page)).toHaveCount(0);
    expect((await getNote(db, note.id))?.body).toBe("First sentence. Second sentence. Third sentence.");
  });

  test("by the Back button: the preview shows the text as it was left, not as the page was first drawn", async ({ page }) => {
    await writeAndLeave(page, "Previewed after Back");

    await page.goBack();
    await expect(page.getByRole("textbox", { name: "Text" })).toHaveText("First sentence. Second sentence.");
    await expect(page.getByRole("region", { name: "Preview" }).locator(".note-body")).toHaveText("First sentence. Second sentence.");
  });

  test("by its link in the list after another tab published it: it shows the note as public", async ({ page, context }) => {
    // Publishing changes where the note stands but not its version, so the version alone cannot tell this tab.
    const title = "Published from another tab";
    const created = await createNote(db, { title });
    const fields = { title, summary: "Ready to publish.", topic: null, project: null, body: "Some text." };
    expect((await saveDraft(db, { id: created.id, baseVersion: created.version, fields })).ok).toBe(true);
    const note = created;
    await page.goto(`/studio/notes/${note.id}`);
    await expect(page.getByRole("textbox", { name: "Text" })).toHaveText("Some text.");
    await page.getByRole("link", { name: "All notes" }).click();
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();

    const other = await context.newPage();
    await other.goto(`/studio/notes/${note.id}`);
    const publishing = other.getByRole("region", { name: "Publishing" });
    await publishing.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(publishing.getByRole("button", { name: "Unpublish" })).toBeVisible();
    await other.close();

    await page.getByRole("link", { name: /Published from another tab/ }).click();
    const here = page.getByRole("region", { name: "Publishing" });
    await expect(here.getByRole("button", { name: "Unpublish" })).toBeVisible();
    await expect(here.getByRole("button", { name: "Publish", exact: true })).toHaveCount(0);
  });

  test("by its link in the list: the text is as it was left, and what is typed next is saved", async ({ page }) => {
    const note = await writeAndLeave(page, "Left and returned to by link");

    await page.getByRole("link", { name: /Left and returned to by link/ }).click();
    const text = page.getByRole("textbox", { name: "Text" });
    await expect(text).toHaveText("First sentence. Second sentence.");

    await text.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" Third sentence.");
    await saved(page);

    await expect(problems(page)).toHaveCount(0);
    expect((await getNote(db, note.id))?.body).toBe("First sentence. Second sentence. Third sentence.");
  });

  test("undo still works on what was typed before leaving", async ({ page }) => {
    await writeAndLeave(page, "Undo after returning");

    await page.goBack();
    const text = page.getByRole("textbox", { name: "Text" });
    await expect(text).toHaveText("First sentence. Second sentence.");
    await text.click();
    await page.keyboard.press("Control+z");
    await expect(text).not.toHaveText("First sentence. Second sentence.");
  });

  test("text that could not be saved before leaving is saved after coming back", async ({ page }) => {
    const note = await createNote(db, { title: "Unsaved, left, returned" });
    await page.goto(`/studio/notes/${note.id}`);
    // A save is posted to whichever studio page is on screen, so a hidden editor posts to the list's address.
    const away = (address: URL) => address.pathname.startsWith("/studio");
    await page.route(away, (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await page.getByRole("textbox", { name: "Text" }).fill("Typed while the site was away.");
    await expect(problems(page)).toContainText("did not reach the site");

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("link", { name: "All notes" }).click();
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();

    // The site is still away on the way back, so the page has to say the text is not saved, and offer to try.
    await page.goBack();
    await expect(page.getByRole("textbox", { name: "Text" })).toHaveText("Typed while the site was away.");
    await expect(problems(page)).toContainText("did not reach the site");
    await expect(page.getByRole("button", { name: "Try now" })).toBeVisible();
    await page.unroute(away);
    await sendAgain(page);
    expect((await getNote(db, note.id))?.body).toBe("Typed while the site was away.");
  });

  test("a note that was left with unsaved text still makes the browser ask before the tab is closed", async ({ page }) => {
    const note = await createNote(db, { title: "Left unsaved, then the tab is closed" });
    await page.goto(`/studio/notes/${note.id}`);
    const away = (route: URL) => route.pathname.startsWith("/studio");
    await page.route(away, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
    await page.getByRole("textbox", { name: "Text" }).click();
    await page.keyboard.type("Typed while the site was away.");
    await expect(problems(page)).toContainText("did not reach the site");

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("link", { name: "All notes" }).click();
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();

    // The editor is hidden now, and its text is still nowhere but in this tab.
    const asked = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const dialog = await asked;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();

    // Once the text is stored, there is nothing to ask about.
    await page.unroute(away);
    await page.goBack();
    await sendAgain(page);
    await page.goForward();
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
    let askedAgain = false;
    page.on("dialog", () => {
      askedAgain = true;
    });
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => page.isClosed()).toBe(true);
    expect(askedAgain).toBe(false);
  });

  test("the list is read again when Back returns to it, so it shows what was just written", async ({ page }) => {
    const note = await createNote(db, { title: "Titled before the visit" });
    await page.goto("/studio");
    await page.getByRole("link", { name: /Titled before the visit/ }).click();
    await page.getByRole("textbox", { name: "Title" }).fill("Titled during the visit");
    await saved(page);

    await page.goBack();
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Titled during the visit/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Titled before the visit/ })).toHaveCount(0);
    expect((await getNote(db, note.id))?.title).toBe("Titled during the visit");
  });

  test.describe("a deleted note is not an editor again when Back returns to it", () => {
    async function remove(page: Page) {
      await expect(page.getByRole("textbox", { name: "Title" })).toBeEditable();
      await page.getByRole("button", { name: "Delete this draft" }).click();
      await page.getByRole("button", { name: "Delete it" }).click();
      await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
    }

    test("when the page comes back as it was left", async ({ page }) => {
      const note = await createNote(db, { title: "Deleted, then Back" });
      await page.goto(`/studio/notes/${note.id}`);
      await remove(page);
      expect(await getNote(db, note.id)).toBeUndefined();

      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
      await expect(page.getByRole("main")).toContainText("This note has been deleted");
      await expect(page.getByRole("textbox")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Delete this draft" })).toHaveCount(0);
    });

    test("when the site is asked for the page again", async ({ page }) => {
      const note = await createNote(db, { title: "Deleted, then Back, from the list" });
      // Arriving from the list makes the list read itself again on the way back, and with it this page.
      await page.goto("/studio");
      await page.getByRole("link", { name: /Deleted, then Back, from the list/ }).click();
      await remove(page);

      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/studio/notes/${note.id}$`));
      await expect(page.getByRole("main")).toContainText(/This note has been deleted|This page was never logged/);
      await expect(page.getByRole("textbox")).toHaveCount(0);
    });
  });
});
