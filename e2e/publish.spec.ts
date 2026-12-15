import { inArray } from "drizzle-orm";

import { connect } from "@/db/connect";
import type { NoteId } from "@/db/ids";
import { notes } from "@/db/schema";
import { noteNumber } from "@/lib/note-format";
import { createNote, getNote, saveDraft } from "@/server/notes/notes";
import type { DraftFields } from "@/server/notes/types";

import { BLOG, OWNER_STATE, SITE } from "./data";
import { askFor, expect, leadsTo, test } from "./hosts";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);

const stamp = Date.now();
const TITLE = `Fresh from the studio ${stamp}`;
const SLUG = `fresh-from-the-studio-${stamp}`;
const FIRST_SUMMARY = "The summary as first published.";
const SECOND_SUMMARY = "The summary as published the second time.";
/** Every public page that lists notes, on both addresses. Each names a note by its address. */
const LISTS = [`${SITE}/`, `${SITE}/llms.txt`, `${BLOG}/`, `${BLOG}/feed.xml`, `${BLOG}/sitemap.xml`, `${BLOG}/llms.txt`];
/** The public pages that print a note's summary. */
const WITH_SUMMARY = [`${BLOG}/${SLUG}`, `${BLOG}/${SLUG}.md`, `${BLOG}/feed.xml`, `${BLOG}/llms.txt`];
/** Success criterion 7: a change is public within five seconds, with no deploy. */
const SOON = { timeout: 5000 };

const created: NoteId[] = [];
let id: NoteId;

async function entryNumber(): Promise<number> {
  const no = (await getNote(db, id))?.no;
  if (no === null || no === undefined) throw new Error("The note has no entry number");
  return no;
}

async function bodies(hosts: Parameters<typeof askFor>[0], pages: string[]) {
  return Promise.all(pages.map(async (path) => ({ path, body: await (await askFor(hosts, path)).text() })));
}

/** A draft with enough text to publish, at version 2. */
async function writtenDraft(title: string, changes: Partial<DraftFields> = {}) {
  const note = await createNote(db, { title });
  created.push(note.id);
  await saveDraft(db, {
    id: note.id,
    baseVersion: note.version,
    fields: { title, summary: "A summary.", topic: null, project: null, body: "Some text.", ...changes },
  });
  return note;
}

/*
  One note, taken through its whole public life in order: published, edited,
  published again, unpublished, published once more, moved twice and
  unpublished. The last step matters to the tests that run after these: it
  goes through the studio, which is what clears the note off the public pages.
  The tests after it that publish a note of their own end the same way.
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

  test("a published note is on every public page within five seconds, with no deploy", async ({ page, site, blog }) => {
    // Asked for while it is a draft: the framework stores that "not found", and publishing has to replace it.
    expect((await blog.get(`/${SLUG}`)).status()).toBe(404);
    expect((await blog.get(`/${SLUG}.md`)).status()).toBe(404);
    for (const { path, body } of await bodies({ site, blog }, LISTS)) expect(body, path).not.toContain(SLUG);

    await page.goto(`/studio/notes/${id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });
    await expect(publishing).toContainText("Not public. Readers cannot see this note.");
    // The history is open beside the editor, and has to notice the publish without being opened again.
    await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "History" }).click();
    const history = page.getByRole("region", { name: "History" });
    await expect(history.getByText("Nothing has been kept yet.")).toBeVisible();
    await publishing.getByRole("button", { name: "Publish", exact: true }).click();

    await expect(page.getByRole("status").filter({ hasText: "Published as No." })).toBeVisible();
    await expect(publishing).toContainText(`Public as No. ${noteNumber(await entryNumber())}. Readers see this text.`);
    await expect(history.getByRole("listitem")).toHaveCount(1);
    await expect(history.getByRole("listitem")).toContainText("Public now");
    await expect(page.getByText("State: Published")).toBeVisible();

    await expect(async () => {
      expect((await blog.get(`/${SLUG}`)).status()).toBe(200);
      expect((await blog.get(`/${SLUG}.md`)).status()).toBe(200);
      for (const { path, body } of await bodies({ site, blog }, LISTS)) expect(body, path).toContain(SLUG);
      for (const { path, body } of await bodies({ site, blog }, WITH_SUMMARY)) expect(body, path).toContain(FIRST_SUMMARY);
    }).toPass(SOON);

    // With a number, a note can be unpublished but no longer deleted.
    await expect(page.getByRole("button", { name: "Delete this draft" })).toHaveCount(0);
    await expect(publishing.getByRole("link", { name: /View on the site/ })).toHaveAttribute("href", `${BLOG}/${SLUG}`);
  });

  test("editing a published note changes nothing readers see until it is published again", async ({ page, site, blog }) => {
    const number = await entryNumber();
    await page.goto(`/studio/notes/${id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });

    await page.getByLabel("Summary").fill(SECOND_SUMMARY);
    await expect(page.getByText(/^Saved at \d/)).toBeVisible({ timeout: 3000 });
    await expect(page.getByText("State: Unpublished changes")).toBeVisible();
    await expect(publishing).toContainText("Readers see the text as it was last published, without your changes.");

    for (const { path, body } of await bodies({ site, blog }, WITH_SUMMARY)) {
      expect(body, path).toContain(FIRST_SUMMARY);
      expect(body, path).not.toContain(SECOND_SUMMARY);
    }

    await publishing.getByRole("button", { name: "Publish changes" }).click();
    await expect(page.getByText("State: Published")).toBeVisible();

    await expect(async () => {
      for (const { path, body } of await bodies({ site, blog }, WITH_SUMMARY)) {
        expect(body, path).toContain(SECOND_SUMMARY);
        expect(body, path).not.toContain(FIRST_SUMMARY);
      }
    }).toPass(SOON);
    expect(await entryNumber()).toBe(number);
    await expect(publishing).toContainText(`Public as No. ${noteNumber(number)}.`);
  });

  test("unpublishing asks first, takes the note off every public page, and keeps its number", async ({ page, site, blog }) => {
    const number = await entryNumber();
    await page.goto(`/studio/notes/${id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });
    const unpublish = publishing.getByRole("button", { name: "Unpublish", exact: true });
    const question = page.getByRole("dialog", { name: /Take this note off the site/ });

    await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "History" }).click();
    const history = page.getByRole("region", { name: "History" });
    await expect(history.getByText("Public now")).toHaveCount(1);

    // The answer in focus is the one that changes nothing.
    await unpublish.click();
    await expect(question.getByRole("button", { name: "Keep it public" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(question).toBeHidden();
    await expect(unpublish).toBeFocused();
    expect((await blog.get(`/${SLUG}`)).status()).toBe(200);

    await unpublish.click();
    await question.getByRole("button", { name: "Unpublish it" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Unpublished." })).toBeVisible();
    await expect(page.getByText("State: Draft")).toBeVisible();
    await expect(publishing).toContainText(`Not public. It was No. ${noteNumber(number)}`);
    // The copies are all still there, and none of them is public.
    await expect(history.getByRole("listitem").first()).toBeVisible();
    await expect(history.getByText("Public now")).toHaveCount(0);

    await expect(async () => {
      expect((await blog.get(`/${SLUG}`)).status()).toBe(404);
      expect((await blog.get(`/${SLUG}.md`)).status()).toBe(404);
      for (const { path, body } of await bodies({ site, blog }, LISTS)) expect(body, path).not.toContain(SLUG);
    }).toPass(SOON);
    // It has had a number, so it still cannot be deleted.
    await expect(page.getByRole("button", { name: "Delete this draft" })).toHaveCount(0);

    await publishing.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(publishing).toContainText(`Public as No. ${noteNumber(number)}.`);
    await expect(async () => {
      expect((await blog.get(`/${SLUG}`)).status()).toBe(200);
      for (const { path, body } of await bodies({ site, blog }, LISTS)) expect(body, path).toContain(SLUG);
    }).toPass(SOON);
  });

  test("a moved note leaves a permanent redirect at its old address, and cannot go back there", async ({ page, site, blog }) => {
    const MOVED = `a-better-address-${stamp}`;
    const THIRD = `a-third-address-${stamp}`;
    await page.goto(`/studio/notes/${id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });
    const change = publishing.getByRole("button", { name: "Change the address" });
    const field = publishing.getByLabel("New address");
    const save = publishing.getByRole("button", { name: "Save the address" });

    await change.click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(SLUG);
    // Said before the move and not only after a refusal: this one cannot be undone.
    await expect(field).toHaveAccessibleDescription(/the note cannot move back to it later/);

    // An address another note has is refused, and nothing moves.
    await field.fill("a-like-is-a-pull-request");
    await save.click();
    await expect(publishing.getByRole("alert").filter({ hasText: "Another note has that address" })).toBeVisible();
    expect((await getNote(db, id))?.slug).toBe(SLUG);

    // What is typed is tidied into an address.
    await field.fill(`A Better Address ${stamp}!`);
    await save.click();
    await expect(publishing.getByText(`${BLOG}/${MOVED}`)).toBeVisible();
    await expect(change).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: "The old address sends readers to the new one." })).toBeVisible();

    await expect(async () => {
      const old = await blog.get(`/${SLUG}`);
      expect(old.status()).toBe(308);
      expect(leadsTo(BLOG, old.headers().location)).toBe(`${BLOG}/${MOVED}`);
      const oldMarkdown = await blog.get(`/${SLUG}.md`);
      expect(oldMarkdown.status()).toBe(308);
      expect(leadsTo(BLOG, oldMarkdown.headers().location)).toBe(`${BLOG}/${MOVED}.md`);
      expect((await blog.get(`/${MOVED}`)).status()).toBe(200);
      for (const { path, body } of await bodies({ site, blog }, LISTS)) {
        expect(body, path).toContain(MOVED);
        expect(body, path).not.toContain(SLUG);
      }
    }).toPass(SOON);
    // Followed, the old address ends at the note.
    await page.goto(`${BLOG}/${SLUG}`);
    await expect(page).toHaveURL(`${BLOG}/${MOVED}`);
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();

    /*
      This browser has now followed the redirect, and a browser keeps a
      permanent redirect for good. If the note went back to its first address,
      the site would send this browser there and its own memory would send it
      away again, until it gave up with "too many redirects". That happened
      here before the studio refused the move.
    */
    await page.goto(`/studio/notes/${id}`);
    await change.click();
    await field.fill(SLUG);
    await save.click();
    await expect(publishing.getByRole("alert").filter({ hasText: "This note used to be at that address" })).toBeVisible();
    expect((await getNote(db, id))?.slug).toBe(MOVED);

    // Onwards is open. Both old addresses then lead straight to the newest.
    await field.fill(THIRD);
    await save.click();
    await expect(publishing.getByText(`${BLOG}/${THIRD}`)).toBeVisible();
    await expect(async () => {
      for (const old of [SLUG, MOVED]) {
        const answer = await blog.get(`/${old}`);
        expect(answer.status(), old).toBe(308);
        expect(leadsTo(BLOG, answer.headers().location), old).toBe(`${BLOG}/${THIRD}`);
      }
      expect((await blog.get(`/${THIRD}`)).status()).toBe(200);
    }).toPass(SOON);
    // The browser that remembers "first address, go to the second" still ends at the note.
    await page.goto(`${BLOG}/${SLUG}`);
    await expect(page).toHaveURL(`${BLOG}/${THIRD}`);
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();

    // Unpublished, none of the addresses leads anywhere: a redirect to a note nobody may read would only tell that it exists.
    await page.goto(`/studio/notes/${id}`);
    await publishing.getByRole("button", { name: "Unpublish", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Unpublish it" }).click();
    await expect(page.getByText("State: Draft")).toBeVisible();
    await expect(async () => {
      for (const address of [SLUG, MOVED, THIRD]) expect((await blog.get(`/${address}`)).status(), address).toBe(404);
      for (const { path, body } of await bodies({ site, blog }, LISTS)) expect(body, path).not.toContain(stamp.toString());
    }).toPass(SOON);
  });

  test("publishing stores what was typed a moment before, and publishes that", async ({ page, blog }) => {
    const title = `Typed and published ${stamp}`;
    const typed = `A summary typed a moment before publishing ${stamp}.`;
    const note = await writtenDraft(title);
    await page.goto(`/studio/notes/${note.id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });

    await page.getByLabel("Summary").fill(typed);
    // Not stored yet: the editor waits for a pause in the typing, and there has been none.
    await expect(page.getByText("Not saved yet")).toBeVisible();
    await publishing.getByRole("button", { name: "Publish", exact: true }).click();

    await expect(page.getByText("State: Published")).toBeVisible();
    await expect(page.getByText(/^Saved at \d/)).toBeVisible();
    await expect(async () => {
      expect(await (await blog.get(`/typed-and-published-${stamp}.md`)).text()).toContain(typed);
    }).toPass(SOON);

    await publishing.getByRole("button", { name: "Unpublish", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Unpublish it" }).click();
    await expect(page.getByText("State: Draft")).toBeVisible();
  });

  test("a tab left open while the note was published in another catches up with its next save", async ({ page }) => {
    const note = await writtenDraft(`Open in two tabs ${stamp}`);
    await page.goto(`/studio/notes/${note.id}`);
    const publishing = page.getByRole("region", { name: "Publishing" });
    const remove = page.getByRole("button", { name: "Delete this draft" });
    await expect(remove).toBeVisible();
    await expect(page.getByText("address follows the title")).toBeVisible();

    const other = await page.context().newPage();
    await other.goto(`/studio/notes/${note.id}`);
    await other.getByRole("region", { name: "Publishing" }).getByRole("button", { name: "Publish", exact: true }).click();
    await expect(other.getByText("State: Published")).toBeVisible();
    const no = (await getNote(db, note.id))?.no;
    if (no === null || no === undefined) throw new Error("The note has no entry number");

    // Publishing leaves the text's version alone, so the first tab's next save is accepted and brings the news.
    await expect(remove).toBeVisible();
    await page.getByLabel("Summary").fill("Changed in the tab that was left open.");
    await expect(page.getByText(/^Saved at \d/)).toBeVisible({ timeout: 3000 });
    await expect(publishing).toContainText(`Public as No. ${noteNumber(no)}. Readers see the text as it was last published`);
    await expect(remove).toHaveCount(0);
    await expect(page.getByText("address follows the title")).toHaveCount(0);

    await publishing.getByRole("button", { name: "Unpublish", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Unpublish it" }).click();
    await expect(page.getByText("State: Draft")).toBeVisible();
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
    await expect(publishing.getByText(`${BLOG}/chosen-${stamp}`)).toBeVisible();
    await expect(page.getByText("address follows the title")).toHaveCount(0);

    await page.getByLabel("Title").fill(`A different title ${stamp}`);
    await expect(page.getByText(/^Saved at \d/)).toBeVisible({ timeout: 3000 });
    await expect(publishing.getByText(`${BLOG}/chosen-${stamp}`)).toBeVisible();
    expect(await getNote(db, draft.id)).toMatchObject({ slug: `chosen-${stamp}`, title: `A different title ${stamp}` });
  });
});
