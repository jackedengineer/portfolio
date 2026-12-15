import { expect, type Page, test } from "@playwright/test";

import { connect } from "@/db/connect";
import type { NoteId } from "@/db/ids";
import { createNote, saveDraft } from "@/server/notes/notes";

import { accessibilityProblems } from "./axe";
import { OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

test.afterAll(() => pool.end());

const WIDTHS = [320, 768, 1024, 1440];
const SIGNED_OUT = { cookies: [], origins: [] };

const fitsItsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/**
 * What runs past the right edge of the window. The page cuts off anything
 * that does, without adding sideways scroll, so `fitsItsWidth` cannot see it.
 * A table or a code sample scrolls inside its own box and is not counted.
 */
const runsOffTheEdge = (page: Page, within: string) =>
  page.evaluate((selector) => {
    const scrolls = (element: Element) => ["auto", "scroll"].includes(getComputedStyle(element).overflowX);
    const inAScroller = (element: Element) => {
      for (let up = element.parentElement; up; up = up.parentElement) if (scrolls(up)) return true;
      return false;
    };
    return [...document.querySelectorAll(`${selector} *`)]
      .filter((element) => element.getClientRects().length > 0 && !inAScroller(element))
      .filter((element) => element.getBoundingClientRect().right > window.innerWidth + 0.5)
      .map((element) => `${element.tagName.toLowerCase()}: ${(element.textContent ?? "").slice(0, 30)}`);
  }, within);

/** True when the control that has the focus sits, in whole or in part, behind the bar at the top of the window. */
const focusIsBehindTheBar = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector(".editor-bar");
    const focused = document.activeElement;
    if (!bar || !focused || focused === document.body || bar.contains(focused)) return false;
    const stuck = bar.getBoundingClientRect();
    const box = focused.getBoundingClientRect();
    return box.top < stuck.bottom - 1 && box.bottom > stuck.top;
  });

/** A draft with every kind of block the editor and the preview have to show, and a kept copy. */
async function fullNote(): Promise<NoteId> {
  const note = await createNote(db, { title: "A note with everything in it" });
  const body = [
    "## A heading",
    "",
    "A paragraph with a [link](https://example.com), `code`, **bold** and *italic* text.",
    "",
    ":::tldr",
    "The short version.",
    ":::",
    "",
    "```ts",
    'const answer: number = 42; // "a string" and a comment',
    "```",
    "",
    "| Column | Another |",
    "| --- | --- |",
    "| A cell that holds a fairly long run of words | 12345 |",
  ].join("\n");
  const fields = { title: "A note with everything in it", summary: "One line.", topic: "Systems", project: null };
  const day = Date.now() - 86_400_000;
  const first = await saveDraft(db, { id: note.id, baseVersion: 1, fields: { ...fields, body }, now: new Date(day) });
  if (!first.ok) throw new Error("seed");
  await saveDraft(db, {
    id: note.id,
    baseVersion: first.version,
    fields: { ...fields, body: `${body}\n\nMore.` },
    now: new Date(day + 3_600_000),
  });
  return note.id;
}

async function openEditor(page: Page, id: NoteId) {
  await page.goto(`/studio/notes/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toBeEditable();
  await expect(page.getByRole("textbox", { name: "Text" })).toBeVisible();
}

/** Tab through the page from the top. Returns each stop, and whether it showed where the focus was. */
async function tabStops(page: Page, limit = 60) {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  const stops: { name: string; marked: boolean }[] = [];
  for (let i = 0; i < limit; i += 1) {
    await page.keyboard.press("Tab");
    // The text editor notes that it has the focus a moment after it gets it.
    await page.waitForTimeout(40);
    const stop = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return null;
      // The text editor draws its mark on its frame, two elements above the one that holds the focus.
      const frames = [element, element.parentElement, element.parentElement?.parentElement].filter((e) => e !== null);
      const outlined = (e: Element | null | undefined) =>
        !!e && getComputedStyle(e).outlineStyle !== "none" && parseFloat(getComputedStyle(e).outlineWidth) >= 2;
      const name =
        element.getAttribute("aria-label") ??
        (element.getAttribute("aria-labelledby") &&
          document.getElementById(element.getAttribute("aria-labelledby")!)?.textContent) ??
        (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement
          ? element.labels?.[0]?.textContent
          : element.textContent) ??
        "";
      return {
        name: `${element.tagName.toLowerCase()}: ${name.trim().replace(/\s+/g, " ").slice(0, 40)}`,
        marked: frames.some(outlined),
      };
    });
    if (!stop) break;
    stops.push(stop);
  }
  return stops;
}

test.describe("the pages a visitor without a session can reach", () => {
  test.use({ storageState: SIGNED_OUT });

  for (const path of ["/studio/sign-in", "/studio/setup"]) {
    test(`${path} has no accessibility problem axe can find, and fits every width`, async ({ page }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await accessibilityProblems(page), `at ${width} pixels`).toEqual([]);
        expect(await fitsItsWidth(page), `sideways scroll at ${width} pixels`).toBe(true);
      }
    });
  }

  test("the check itself finds a fault when one is put in the page", async ({ page }) => {
    await page.goto("/studio/sign-in");
    // Wait for the page to be its finished self: it removes what is added to it before then.
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeEnabled();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      document.querySelector("main")?.insertAdjacentHTML("beforeend", '<button id="nameless"></button>');
    });

    expect(await accessibilityProblems(page)).toEqual(["button-name (critical): #nameless"]);
  });

  test("the sign-in page can be used from the keyboard, and shows where the focus is", async ({ page }) => {
    await page.goto("/studio/sign-in");
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
    const stops = await tabStops(page);

    expect(stops.map((stop) => stop.name)).toContain("button: Sign in with a passkey");
    expect(stops.filter((stop) => !stop.marked)).toEqual([]);
  });
});

test.describe("the studio", () => {
  test.use({ storageState: OWNER_STATE });

  test("the list has no accessibility problem axe can find, and fits every width", async ({ page }) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/studio");
      await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
      expect(await accessibilityProblems(page), `at ${width} pixels`).toEqual([]);
      expect(await fitsItsWidth(page), `sideways scroll at ${width} pixels`).toBe(true);
    }
  });

  test("the list can be used from the keyboard, and shows where the focus is", async ({ page }) => {
    await page.goto("/studio");
    await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
    const stops = await tabStops(page);
    const names = stops.map((stop) => stop.name);

    expect(names).toContain("button: New note");
    expect(names).toContain("button: Sign out");
    expect(names.some((name) => name.startsWith("a: An unpublished draft"))).toBe(true);
    expect(stops.filter((stop) => !stop.marked)).toEqual([]);
  });

  test("the editor has no accessibility problem axe can find, and fits every width", async ({ page }) => {
    const id = await fullNote();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await openEditor(page, id);
      expect(await accessibilityProblems(page), `writing, at ${width} pixels`).toEqual([]);
      expect(await fitsItsWidth(page), `sideways scroll while writing, at ${width} pixels`).toBe(true);

      const show = page.getByRole("group", { name: "Show" });
      if (width < 1024) {
        await show.getByRole("button", { name: "Preview" }).click();
        await expect(page.getByRole("region", { name: "Preview" })).toBeVisible();
        expect(await accessibilityProblems(page), `the preview, at ${width} pixels`).toEqual([]);
        expect(await fitsItsWidth(page), `sideways scroll in the preview, at ${width} pixels`).toBe(true);
      }

      await show.getByRole("button", { name: "History" }).click();
      const history = page.getByRole("region", { name: "History" });
      await history.getByRole("listitem").first().getByRole("button").click();
      await expect(history.getByRole("article")).toBeVisible();
      expect(await accessibilityProblems(page), `the history, at ${width} pixels`).toEqual([]);
      expect(await fitsItsWidth(page), `sideways scroll in the history, at ${width} pixels`).toBe(true);
    }
  });

  test("the editor's notice about a problem passes the same checks", async ({ page }) => {
    const id = await fullNote();
    await openEditor(page, id);
    await page.route("**/studio/notes/**", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await page.getByRole("textbox", { name: "Title" }).fill("A title the site never received");
    await expect(page.getByRole("button", { name: "Try now" })).toBeVisible();

    expect(await accessibilityProblems(page)).toEqual([]);
  });

  test("every control in the editor can be reached from the keyboard, in reading order, and shows the focus", async ({ page }) => {
    const id = await fullNote();
    await page.setViewportSize({ width: 1440, height: 900 });
    await openEditor(page, id);
    const stops = await tabStops(page);
    const names = stops.map((stop) => stop.name);

    const expected = [
      "a: All notes",
      "button: Preview",
      "button: History",
      "input: Title",
      "textarea: Summary",
      "input: Topic",
      "select: Project",
      "button: Bold",
      "button: Italic",
      "button: Link",
      "button: TL;DR",
      "button: Margin note",
      "button: Code",
      "div: Text",
      "button: Delete this draft",
    ];
    // Each is there, and they come in this order. Other stops, such as links in the preview, may sit between them.
    expect(names.filter((name) => expected.includes(name))).toEqual(expected);
    expect(stops.filter((stop) => !stop.marked)).toEqual([]);

    // The editor's frame is marked only while the editor has the focus, so the mark means something.
    const frame = page.locator(".cm-editor").filter({ visible: true });
    const outline = () => frame.evaluate((element) => getComputedStyle(element).outlineStyle);
    await page.getByRole("textbox", { name: "Title" }).focus();
    await expect.poll(outline).toBe("none");
    await page.getByRole("textbox", { name: "Text" }).focus();
    await expect.poll(outline).toBe("solid");
  });
  /*
    The bar that says "saved or not" stays at the top of the window, and on a
    narrow screen it is three rows tall. Whatever is scrolled into view, by
    Tab or by the caret, has to come to rest below it.
  */
  test.describe("on a narrow screen, under the bar that stays at the top", () => {
    test.use({ viewport: { width: 320, height: 640 } });

    async function longNote(): Promise<NoteId> {
      const note = await createNote(db, { title: "Long enough to scroll" });
      const body = Array.from({ length: 120 }, (_, line) => `Line ${line + 1} of a long note.`).join("\n\n");
      const fields = { title: "Long enough to scroll", summary: "One line.", topic: "Systems", project: null, body };
      const saved = await saveDraft(db, { id: note.id, baseVersion: 1, fields });
      if (!saved.ok) throw new Error("seed");
      return note.id;
    }

    test("a long new address wraps where it is shown, and is not cut off", async ({ page }) => {
      // An address is one word, up to 80 characters, with nowhere to break unless the page allows it anywhere.
      const address = `a${Date.now()}${"b".repeat(60)}`;
      await openEditor(page, (await createNote(db, { title: "Moved to a long address" })).id);
      const publishing = page.getByRole("region", { name: "Publishing" });
      await publishing.getByRole("button", { name: "Change the address" }).click();
      await publishing.getByLabel("New address").fill(address);
      await publishing.getByRole("button", { name: "Save the address" }).click();
      await expect(page.getByRole("status").filter({ hasText: `The address is now ${address}.` })).toBeVisible();

      expect(await runsOffTheEdge(page, "main")).toEqual([]);
      expect(await fitsItsWidth(page)).toBe(true);
    });

    test("no control that Shift+Tab reaches is left behind the bar", async ({ page }) => {
      await openEditor(page, await longNote());
      await page.getByRole("textbox", { name: "Text" }).click();
      await page.keyboard.press("Control+End");

      const hidden: string[] = [];
      for (let stop = 0; stop < 16; stop += 1) {
        await page.keyboard.press("Shift+Tab");
        await page.waitForTimeout(60);
        if (await focusIsBehindTheBar(page)) {
          hidden.push(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 60) ?? ""));
        }
      }

      expect(hidden).toEqual([]);
    });

    test("the caret is not behind the bar after a jump to the top of a long text", async ({ page }) => {
      await openEditor(page, await longNote());
      const text = page.getByRole("textbox", { name: "Text" });
      await text.click();
      await page.keyboard.press("Control+End");
      await expect(text.locator(".cm-line").last()).toBeInViewport();

      await page.keyboard.press("Control+Home");

      const firstLine = text.locator(".cm-line").first();
      await expect(firstLine).toBeInViewport();
      const clear = await page.evaluate(() => {
        const bar = document.querySelector(".editor-bar")!.getBoundingClientRect();
        const line = document.querySelector(".cm-content .cm-line")!.getBoundingClientRect();
        return line.top >= bar.bottom - 1;
      });
      expect(clear).toBe(true);
    });

    test("a long word or piece of code is broken, not cut off at the edge", async ({ page }) => {
      const note = await createNote(db, { title: "Pneumonoultramicroscopicsilicovolcanoconiosis" });
      const body = "Call `generateAuthenticationOptionsForTheOwnerOfThisSite` first.\n\nhttps://example.com/a/very/long/address/that/has/no/spaces/in/it/at/all";
      const fields = { title: "Pneumonoultramicroscopicsilicovolcanoconiosis", summary: "", topic: null, project: null };
      const first = await saveDraft(db, { id: note.id, baseVersion: 1, fields: { ...fields, body }, now: new Date(Date.now() - 3_600_000) });
      if (!first.ok) throw new Error("seed");
      const second = await saveDraft(db, { id: note.id, baseVersion: first.version, fields: { ...fields, body: `${body}\n\nMore.` } });
      if (!second.ok) throw new Error("seed");
      await openEditor(page, note.id);
      const show = page.getByRole("group", { name: "Show" });

      await show.getByRole("button", { name: "Preview" }).click();
      await expect(page.getByRole("region", { name: "Preview" })).toContainText("generateAuthenticationOptions");
      expect(await runsOffTheEdge(page, "main")).toEqual([]);

      await show.getByRole("button", { name: "History" }).click();
      const history = page.getByRole("region", { name: "History" });
      await history.getByRole("listitem").first().getByRole("button").click();
      await expect(history.getByRole("article")).toContainText("generateAuthenticationOptions");
      expect(await runsOffTheEdge(page, "main")).toEqual([]);
    });
  });

  test("the preview can take the focus, so that the keyboard can scroll it where it scrolls by itself", async ({ page }) => {
    // No link and no code sample: nothing in the preview takes the focus for it.
    const note = await createNote(db, { title: "Only prose" });
    const body = Array.from({ length: 80 }, (_, n) => `Paragraph ${n + 1} of plain prose.`).join("\n\n");
    const saved = await saveDraft(db, {
      id: note.id,
      baseVersion: 1,
      fields: { title: "Only prose", summary: "", topic: null, project: null, body },
    });
    if (!saved.ok) throw new Error("seed");
    await page.setViewportSize({ width: 1440, height: 900 });
    await openEditor(page, note.id);
    const preview = page.getByRole("region", { name: "Preview" });
    const pane = page.locator(".preview-pane");

    await preview.focus();
    await expect(preview).toBeFocused();
    expect(await preview.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
    await page.keyboard.press("PageDown");

    await expect.poll(() => pane.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await accessibilityProblems(page)).toEqual([]);
  });
});
