import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { NoteId, RevisionId } from "@/db/ids";
import { notes, redirects, revisions } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";

import {
  changeAddress,
  createNote,
  deleteNote,
  getNote,
  getPublishedBySlug,
  getRevision,
  listNotes,
  listPublished,
  listRedirects,
  listRevisions,
  publishNote,
  restoreRevision,
  saveDraft,
  unpublishNote,
} from "./notes";
import type { DraftFields } from "./types";

describe("the notes repository", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(() => emptyTables(db));

  /** The text writtenNote() gives a note. */
  const written = (title: string, changes: Partial<DraftFields> = {}): DraftFields => ({
    title,
    summary: `About ${title}.`,
    topic: null,
    project: null,
    body: `Body of ${title}.`,
    ...changes,
  });

  /** A note with enough text to publish, at version 1. */
  async function writtenNote(title: string) {
    const note = await createNote(db, { title });
    const { summary, body } = written(title);
    await db.update(notes).set({ summary, body }).where(eq(notes.id, note.id));
    return note;
  }

  const missingId = "00000000-0000-4000-8000-000000000000" as NoteId;

  describe("createNote", () => {
    it("starts a draft whose address comes from the title", async () => {
      expect(await createNote(db, { title: "A like is a pull request" })).toMatchObject({
        slug: "a-like-is-a-pull-request",
        version: 1,
      });
    });

    it("gives the second note with the same title a different address", async () => {
      await createNote(db, { title: "Same title" });
      expect((await createNote(db, { title: "Same title" })).slug).toBe("same-title-2");
      expect((await createNote(db, { title: "Same title" })).slug).toBe("same-title-3");
    });

    it("steps around an address the site uses for its own pages", async () => {
      expect((await createNote(db, { title: "Studio" })).slug).toBe("studio-2");
    });

    it("calls a note with no usable title untitled", async () => {
      expect((await createNote(db, {})).slug).toBe("untitled");
      expect((await createNote(db, { title: "!!!" })).slug).toBe("untitled-2");
    });
  });

  describe("publishNote", () => {
    it("gives each note the next entry number", async () => {
      const first = await writtenNote("First");
      const second = await writtenNote("Second");
      expect(await publishNote(db, { id: first.id, baseVersion: 1 })).toEqual({ ok: true, no: 1 });
      expect(await publishNote(db, { id: second.id, baseVersion: 1 })).toEqual({ ok: true, no: 2 });
    });

    it("never gives two notes the same number when they are published at once", async () => {
      const ids = await Promise.all(["A", "B", "C"].map(async (title) => (await writtenNote(title)).id));
      const results = await Promise.all(ids.map((id) => publishNote(db, { id, baseVersion: 1 })));
      expect(results.map((r) => (r.ok ? r.no : r.reason)).sort()).toEqual([1, 2, 3]);
    });

    it("keeps a note's number when it is published again", async () => {
      const note = await writtenNote("Stays first");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      await publishNote(db, { id: (await writtenNote("Second")).id, baseVersion: 1 });
      expect(await publishNote(db, { id: note.id, baseVersion: 1 })).toEqual({ ok: true, no: 1 });
    });

    it("keeps the first-published date and moves the updated date when new text is published", async () => {
      const note = await writtenNote("Twice");
      const first = new Date("2026-12-01T10:00:00Z");
      const second = new Date("2026-12-05T10:00:00Z");
      await publishNote(db, { id: note.id, baseVersion: 1, now: first });
      expect(await getPublishedBySlug(db, note.slug)).toMatchObject({ publishedAt: first, updatedAt: first });

      await saveDraft(db, { id: note.id, baseVersion: 1, fields: written("Twice", { body: "Said better." }) });
      await publishNote(db, { id: note.id, baseVersion: 2, now: second });
      expect(await getPublishedBySlug(db, note.slug)).toMatchObject({
        publishedAt: first,
        updatedAt: second,
        body: "Said better.",
      });
    });

    describe("when the text is what readers already see", () => {
      const first = new Date("2026-12-01T10:00:00Z");
      const later = new Date("2026-12-05T10:00:00Z");
      const publishes = async (id: NoteId) => (await listRevisions(db, id)).filter((copy) => copy.reason === "publish");

      it("writes nothing: no new copy, and the updated date stays", async () => {
        const note = await writtenNote("Once");
        await publishNote(db, { id: note.id, baseVersion: 1, now: first });

        expect(await publishNote(db, { id: note.id, baseVersion: 1, now: later })).toEqual({ ok: true, no: 1 });

        expect(await publishes(note.id)).toHaveLength(1);
        expect(await getPublishedBySlug(db, note.slug)).toMatchObject({ updatedAt: first });
      });

      it("writes nothing for text that was changed and then changed back", async () => {
        const note = await writtenNote("Back again");
        await publishNote(db, { id: note.id, baseVersion: 1, now: first });
        await saveDraft(db, { id: note.id, baseVersion: 1, fields: written("Back again", { body: "A detour." }) });
        await saveDraft(db, { id: note.id, baseVersion: 2, fields: written("Back again") });

        expect(await publishNote(db, { id: note.id, baseVersion: 3, now: later })).toEqual({ ok: true, no: 1 });

        expect(await publishes(note.id)).toHaveLength(1);
        expect(await getPublishedBySlug(db, note.slug)).toMatchObject({ updatedAt: first });
      });

      it("is still refused from a stale tab", async () => {
        const note = await writtenNote("Stale");
        await publishNote(db, { id: note.id, baseVersion: 1, now: first });
        await db.update(notes).set({ version: 6 }).where(eq(notes.id, note.id));

        expect(await publishNote(db, { id: note.id, baseVersion: 1, now: later })).toMatchObject({ reason: "conflict" });
      });
    });

    it("publishes the topic and the project with the text", async () => {
      const note = await writtenNote("Tagged");
      await db.update(notes).set({ topic: "Data model", project: "Merge" }).where(eq(notes.id, note.id));
      await publishNote(db, { id: note.id, baseVersion: 1 });
      expect(await getPublishedBySlug(db, note.slug)).toMatchObject({ topic: "Data model", project: "Merge" });
    });

    it("refuses, and publishes nothing, when the note changed since the caller read it", async () => {
      const note = await writtenNote("Moved on");
      await db.update(notes).set({ version: 4 }).where(eq(notes.id, note.id));
      expect(await publishNote(db, { id: note.id, baseVersion: 1 })).toEqual({
        ok: false,
        reason: "conflict",
        currentVersion: 4,
      });
      expect(await listPublished(db)).toEqual([]);
    });

    it("refuses a note with no title, summary or body, and says which", async () => {
      const note = await createNote(db, {});
      expect(await publishNote(db, { id: note.id, baseVersion: 1 })).toEqual({
        ok: false,
        reason: "incomplete",
        missing: ["title", "summary", "body"],
      });
    });

    it("refuses an id that does not exist", async () => {
      expect(await publishNote(db, { id: missingId, baseVersion: 1 })).toEqual({ ok: false, reason: "not-found" });
    });
  });

  describe("unpublishNote", () => {
    it("takes the note away from readers", async () => {
      const note = await writtenNote("Going quiet");
      await publishNote(db, { id: note.id, baseVersion: 1 });

      expect(await unpublishNote(db, note.id)).toEqual({ ok: true });

      expect(await getPublishedBySlug(db, note.slug)).toBeUndefined();
      expect(await listPublished(db)).toEqual([]);
      expect(await getNote(db, note.id)).toMatchObject({ state: "draft", no: 1, body: "Body of Going quiet." });
    });

    it("keeps the entry number and the first-published date for when it is published again", async () => {
      const note = await writtenNote("Away and back");
      const first = new Date("2026-12-01T10:00:00Z");
      const again = new Date("2026-12-09T10:00:00Z");
      await publishNote(db, { id: note.id, baseVersion: 1, now: first });
      await unpublishNote(db, note.id);
      await publishNote(db, { id: (await writtenNote("Meanwhile")).id, baseVersion: 1 });

      expect(await publishNote(db, { id: note.id, baseVersion: 1, now: again })).toEqual({ ok: true, no: 1 });
      expect(await getPublishedBySlug(db, note.slug)).toMatchObject({ no: 1, publishedAt: first, updatedAt: again });
    });

    it("keeps the copy that was public in the history, no longer marked as what readers see", async () => {
      const note = await writtenNote("Kept on file");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      await unpublishNote(db, note.id);

      expect(await listRevisions(db, note.id)).toEqual([expect.objectContaining({ reason: "publish", published: false })]);
    });

    it("leaves other notes public", async () => {
      const going = await writtenNote("Going");
      const staying = await writtenNote("Staying");
      await publishNote(db, { id: going.id, baseVersion: 1 });
      await publishNote(db, { id: staying.id, baseVersion: 1 });
      await unpublishNote(db, going.id);

      expect((await listPublished(db)).map((note) => note.slug)).toEqual(["staying"]);
    });

    it("changes nothing for a note that is not public, and finds nothing for one that does not exist", async () => {
      const draft = await writtenNote("Never out");
      expect(await unpublishNote(db, draft.id)).toEqual({ ok: true });
      expect(await getNote(db, draft.id)).toMatchObject({ state: "draft", no: null });
      expect(await unpublishNote(db, missingId)).toEqual({ ok: false, reason: "not-found" });
    });
  });

  describe("changeAddress", () => {
    const redirectRows = () => db.select({ from: redirects.fromSlug, noteId: redirects.noteId }).from(redirects);

    it("moves a published note and sends its old address to the new one", async () => {
      const note = await writtenNote("First thoughts");
      await publishNote(db, { id: note.id, baseVersion: 1 });

      expect(await changeAddress(db, { id: note.id, slug: "second-thoughts" })).toEqual({ ok: true, slug: "second-thoughts" });

      expect(await getPublishedBySlug(db, "second-thoughts")).toMatchObject({ title: "First thoughts" });
      expect(await getPublishedBySlug(db, "first-thoughts")).toBeUndefined();
      expect(await listRedirects(db)).toEqual([{ from: "first-thoughts", to: "second-thoughts" }]);
    });

    it("sends every earlier address straight to the newest one", async () => {
      const note = await writtenNote("One");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      await changeAddress(db, { id: note.id, slug: "two" });
      await changeAddress(db, { id: note.id, slug: "three" });

      expect((await listRedirects(db)).sort((a, b) => a.from.localeCompare(b.from))).toEqual([
        { from: "one", to: "three" },
        { from: "two", to: "three" },
      ]);
    });

    /*
      A browser keeps a permanent redirect for good. One that followed
      "there" to "and-back" would be sent from "and-back" to "there" by the
      site and from "there" to "and-back" by its own memory, without end. The
      browser tests found exactly that, so an address a note has left stays left.
    */
    it("refuses to move a note back to an address it left, and changes nothing", async () => {
      const note = await writtenNote("There");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      await changeAddress(db, { id: note.id, slug: "and-back" });

      expect(await changeAddress(db, { id: note.id, slug: "there" })).toEqual({ ok: false, reason: "left" });

      expect(await getNote(db, note.id)).toMatchObject({ slug: "and-back" });
      expect(await listRedirects(db)).toEqual([{ from: "there", to: "and-back" }]);
      // Somewhere new is still open to it, and both old addresses lead there.
      expect(await changeAddress(db, { id: note.id, slug: "onwards" })).toEqual({ ok: true, slug: "onwards" });
      expect((await listRedirects(db)).sort((a, b) => a.from.localeCompare(b.from))).toEqual([
        { from: "and-back", to: "onwards" },
        { from: "there", to: "onwards" },
      ]);
    });

    it("lets a note that was never published move back: nobody was sent on from its old address", async () => {
      const note = await writtenNote("Draft");
      await changeAddress(db, { id: note.id, slug: "elsewhere" });

      expect(await changeAddress(db, { id: note.id, slug: "draft" })).toEqual({ ok: true, slug: "draft" });
      expect(await redirectRows()).toEqual([]);
    });

    it("keeps the old address of a note that is not public now, and sends it on once the note is public again", async () => {
      const note = await writtenNote("Withdrawn first");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      await unpublishNote(db, note.id);

      expect(await changeAddress(db, { id: note.id, slug: "moved-while-away" })).toEqual({ ok: true, slug: "moved-while-away" });

      // The note has a number, so readers may hold its first address: the row is written now.
      expect(await redirectRows()).toEqual([{ from: "withdrawn-first", noteId: note.id }]);
      expect(await listRedirects(db)).toEqual([]);
      await publishNote(db, { id: note.id, baseVersion: 1 });
      expect(await listRedirects(db)).toEqual([{ from: "withdrawn-first", to: "moved-while-away" }]);
    });

    it("writes no redirect for a note that was never published, whose address nobody has seen", async () => {
      const draft = await writtenNote("Working title");
      expect(await changeAddress(db, { id: draft.id, slug: "final-title" })).toEqual({ ok: true, slug: "final-title" });
      expect(await redirectRows()).toEqual([]);
      expect(await getNote(db, draft.id)).toMatchObject({ slug: "final-title" });
    });

    it("stops a chosen address from following the title", async () => {
      const draft = await writtenNote("Working title");
      await changeAddress(db, { id: draft.id, slug: "chosen" });

      const saved = await saveDraft(db, { id: draft.id, baseVersion: 1, fields: written("A different title") });

      expect(saved).toMatchObject({ ok: true, slug: "chosen" });
      expect(await getNote(db, draft.id)).toMatchObject({ slug: "chosen", addressChosen: true });
    });

    it("counts keeping the address it has as choosing it", async () => {
      const draft = await writtenNote("Keep me");
      expect(await getNote(db, draft.id)).toMatchObject({ addressChosen: false });

      expect(await changeAddress(db, { id: draft.id, slug: "keep-me" })).toEqual({ ok: true, slug: "keep-me" });

      await saveDraft(db, { id: draft.id, baseVersion: 1, fields: written("Renamed") });
      expect(await getNote(db, draft.id)).toMatchObject({ slug: "keep-me", addressChosen: true });
      expect(await redirectRows()).toEqual([]);
    });

    it("refuses an address another note has, and changes nothing", async () => {
      const note = await writtenNote("Mine");
      await writtenNote("Theirs");
      await publishNote(db, { id: note.id, baseVersion: 1 });

      expect(await changeAddress(db, { id: note.id, slug: "theirs" })).toEqual({ ok: false, reason: "taken" });

      expect(await getNote(db, note.id)).toMatchObject({ slug: "mine", addressChosen: false });
      expect(await redirectRows()).toEqual([]);
    });

    it("refuses an address that still leads to another note", async () => {
      const moved = await writtenNote("Old home");
      await publishNote(db, { id: moved.id, baseVersion: 1 });
      await changeAddress(db, { id: moved.id, slug: "new-home" });
      const other = await writtenNote("Squatter");

      expect(await changeAddress(db, { id: other.id, slug: "old-home" })).toEqual({ ok: false, reason: "taken" });

      expect(await getNote(db, other.id)).toMatchObject({ slug: "squatter" });
      expect(await listRedirects(db)).toEqual([{ from: "old-home", to: "new-home" }]);
    });

    // Two notes asking for one address at the same moment are in e2e/numbering.spec.ts, which has connections that can race.

    it("finds nothing for a note that does not exist", async () => {
      expect(await changeAddress(db, { id: missingId, slug: "anywhere" })).toEqual({ ok: false, reason: "not-found" });
    });

    it("refuses an address the site uses for its own pages", async () => {
      const note = await createNote(db, { title: "Somewhere" });
      for (const slug of ["studio", "api", "notes", "md"]) {
        expect(await changeAddress(db, { id: note.id, slug })).toEqual({ ok: false, reason: "reserved" });
      }
      expect((await getNote(db, note.id))?.slug).toBe("somewhere");
    });

    it("lists no redirect to a note readers cannot see", async () => {
      const note = await writtenNote("Withdrawn");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      await changeAddress(db, { id: note.id, slug: "withdrawn-later" });
      expect(await listRedirects(db)).toHaveLength(1);

      await unpublishNote(db, note.id);

      expect(await listRedirects(db)).toEqual([]);
    });
  });

  describe("saveDraft", () => {
    const fields = (changes: Partial<DraftFields> = {}): DraftFields => ({
      title: "A title",
      summary: "A summary.",
      topic: null,
      project: null,
      body: "Some text.",
      ...changes,
    });

    it("stores the fields and raises the version by one", async () => {
      const note = await createNote(db, {});
      const now = new Date("2026-03-01T10:00:00Z");

      const result = await saveDraft(db, {
        id: note.id,
        baseVersion: 1,
        fields: fields({ topic: "Systems", project: "merge" }),
        now,
      });

      expect(result).toEqual({
        ok: true,
        version: 2,
        savedAt: now,
        slug: "a-title",
        state: "draft",
        no: null,
        addressChosen: false,
      });
      expect(await getNote(db, note.id)).toMatchObject({
        title: "A title",
        summary: "A summary.",
        topic: "Systems",
        project: "merge",
        body: "Some text.",
        version: 2,
        updatedAt: now,
      });
    });

    /*
      A second tab learns from its next save what another tab did: that the
      note now has an entry number, or an address somebody chose. Without
      these the tab would go on offering to delete a published note.
    */
    it("says the note's entry number and whether its address was chosen, as they are now", async () => {
      const note = await createNote(db, {});
      const first = await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields() });
      expect(first).toMatchObject({ ok: true, no: null, addressChosen: false });

      await changeAddress(db, { id: note.id, slug: "chosen" });
      const published = await publishNote(db, { id: note.id, baseVersion: 2 });
      if (!published.ok) throw new Error("The note was not published");

      const edited = await saveDraft(db, { id: note.id, baseVersion: 2, fields: fields({ body: "More text." }) });
      expect(edited).toMatchObject({ ok: true, slug: "chosen", state: "changed", no: published.no, addressChosen: true });
      // A save that changes nothing answers the same way.
      const again = await saveDraft(db, { id: note.id, baseVersion: 3, fields: fields({ body: "More text." }) });
      expect(again).toMatchObject({ ok: true, version: 3, no: published.no, addressChosen: true });
    });

    it("refuses a save made from an older version and leaves the stored text alone", async () => {
      const note = await createNote(db, {});
      await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ body: "Written in the other tab." }) });

      const stale = await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ body: "Written in this tab." }) });

      expect(stale).toEqual({ ok: false, reason: "conflict", currentVersion: 2 });
      expect(await getNote(db, note.id)).toMatchObject({ body: "Written in the other tab.", version: 2 });
    });

    // Saves that race each other are in e2e/numbering.spec.ts. This database has one connection, so nothing races here.

    it("refuses an id that does not exist", async () => {
      expect(await saveDraft(db, { id: missingId, baseVersion: 1, fields: fields() })).toEqual({
        ok: false,
        reason: "not-found",
      });
    });

    describe("the address of a note that has never been published", () => {
      it("follows the title", async () => {
        const note = await createNote(db, {});
        expect(note.slug).toBe("untitled");

        const first = await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ title: "A like" }) });
        const second = await saveDraft(db, {
          id: note.id,
          baseVersion: 2,
          fields: fields({ title: "A like is a pull request" }),
        });

        expect(first).toMatchObject({ slug: "a-like" });
        expect(second).toMatchObject({ slug: "a-like-is-a-pull-request" });
      });

      it("steps around an address the site uses for its own pages", async () => {
        const note = await createNote(db, {});
        expect(await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ title: "Notes" }) })).toMatchObject({
          slug: "notes-2",
        });
      });

      it("goes back to untitled when the title is emptied", async () => {
        const note = await createNote(db, { title: "Something" });
        expect(await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ title: "  " }) })).toMatchObject({
          slug: "untitled",
        });
      });

      it("steps around an address another note has", async () => {
        await createNote(db, { title: "Same title" });
        const note = await createNote(db, {});

        expect(
          await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ title: "Same title" }) }),
        ).toMatchObject({ slug: "same-title-2" });
      });

      it("keeps its numbered address when saved again with the same title", async () => {
        await createNote(db, { title: "Same title" });
        const note = await createNote(db, { title: "Same title" });
        await createNote(db, { title: "Same title" });

        const saved = await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ title: "Same title" }) });

        expect(saved).toMatchObject({ slug: "same-title-2" });
      });

      it("steps around an address that redirects to another note", async () => {
        const moved = await createNote(db, { title: "New name" });
        await db.insert(redirects).values({ fromSlug: "old-name", noteId: moved.id });
        const note = await createNote(db, {});

        expect(
          await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ title: "Old name" }) }),
        ).toMatchObject({ slug: "old-name-2" });
      });
    });

    it("leaves the address alone once the note has an entry number, public or not", async () => {
      const note = await writtenNote("First name");
      await publishNote(db, { id: note.id, baseVersion: 1 });

      const whilePublic = await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ title: "Second name" }) });
      await db.update(notes).set({ publishedRevisionId: null }).where(eq(notes.id, note.id));
      const afterUnpublishing = await saveDraft(db, { id: note.id, baseVersion: 2, fields: fields({ title: "Third name" }) });

      expect(whilePublic).toMatchObject({ ok: true, slug: "first-name" });
      expect(afterUnpublishing).toMatchObject({ ok: true, slug: "first-name" });
    });

    describe("the copies kept while editing", () => {
      const minute = (n: number) => new Date(Date.UTC(2026, 2, 1, 10, n));
      const kept = (id: NoteId) =>
        db
          .select({ reason: revisions.reason, body: revisions.body, noteVersion: revisions.noteVersion, at: revisions.createdAt })
          .from(revisions)
          .where(eq(revisions.noteId, id))
          .orderBy(revisions.createdAt);
      const write = (id: NoteId, baseVersion: number, body: string, now: Date) =>
        saveDraft(db, { id, baseVersion, fields: fields({ body }), now });

      it("keeps nothing for the first text saved, because it replaces no text", async () => {
        const note = await createNote(db, {});

        await write(note.id, 1, "First.", minute(0));

        expect(await kept(note.id)).toEqual([]);
      });

      it("keeps the text a save replaces, not the text it stores", async () => {
        const note = await createNote(db, {});
        await write(note.id, 1, "First.", minute(0));

        await write(note.id, 2, "Second.", minute(1));

        expect(await kept(note.id)).toEqual([{ reason: "autosave", body: "First.", noteVersion: 2, at: minute(1) }]);
      });

      it("keeps one copy for saves less than ten minutes apart", async () => {
        const note = await createNote(db, {});
        await write(note.id, 1, "First.", minute(0));
        await write(note.id, 2, "Second.", minute(1));

        await write(note.id, 3, "Third.", minute(2));
        await write(note.id, 4, "Fourth.", minute(9));

        expect((await kept(note.id)).map((copy) => copy.body)).toEqual(["First."]);
      });

      it("keeps another once more than ten minutes have passed since the last copy", async () => {
        const note = await createNote(db, {});
        await write(note.id, 1, "First.", minute(0));
        await write(note.id, 2, "Second.", minute(1));

        await write(note.id, 3, "At ten.", minute(11));
        expect(await kept(note.id)).toHaveLength(1);

        await write(note.id, 4, "Just after.", new Date(minute(11).getTime() + 1));
        expect(await kept(note.id)).toEqual([
          { reason: "autosave", body: "First.", noteVersion: 2, at: minute(1) },
          { reason: "autosave", body: "At ten.", noteVersion: 4, at: new Date(minute(11).getTime() + 1) },
        ]);
      });

      it("keeps a day's writing when the next day begins by wiping it", async () => {
        const note = await createNote(db, {});
        await write(note.id, 1, "T", minute(0));
        await write(note.id, 2, "The whole essay.", minute(9));

        // Select all, then a stray key: the first save of the new day holds one letter.
        await write(note.id, 3, "x", minute(24 * 60));

        expect((await kept(note.id)).map((copy) => copy.body)).toEqual(["T", "The whole essay."]);
      });

      it("writes nothing at all for a save that changes nothing", async () => {
        const note = await createNote(db, {});
        await write(note.id, 1, "First.", minute(0));
        const second = await write(note.id, 2, "Second.", minute(1));

        const again = await write(note.id, 3, "Second.", minute(30));

        expect(again).toEqual(second);
        expect(await kept(note.id)).toHaveLength(1);
        expect(await getNote(db, note.id)).toMatchObject({ version: 3, updatedAt: minute(1) });
      });

      it("answers a save of the very text that is stored as saved, whatever version it names", async () => {
        // The save arrived and its answer was lost on the way back, so the editor sends it again.
        const note = await createNote(db, {});
        const first = await write(note.id, 1, "Sent twice.", minute(0));

        const again = await write(note.id, 1, "Sent twice.", minute(1));

        expect(again).toEqual(first);
        expect(await getNote(db, note.id)).toMatchObject({ version: 2, updatedAt: minute(0) });
      });

      it("does not keep the same text twice in a row", async () => {
        const note = await createNote(db, {});
        await write(note.id, 1, "A.", minute(0));
        await write(note.id, 2, "B.", minute(1));
        await write(note.id, 3, "A.", minute(2));

        // More than ten minutes on, the text being replaced is "A." again, which the newest copy already holds.
        await write(note.id, 4, "C.", minute(20));

        expect((await kept(note.id)).map((copy) => copy.body)).toEqual(["A."]);
      });

      it("counts a publish as a copy, so a save soon after it keeps nothing", async () => {
        const note = await createNote(db, {});
        await write(note.id, 1, "Ready.", minute(0));
        await publishNote(db, { id: note.id, baseVersion: 2, now: minute(20) });

        await write(note.id, 2, "Edited.", minute(25));
        expect((await kept(note.id)).map((copy) => copy.reason)).toEqual(["publish"]);

        await write(note.id, 3, "Edited more.", minute(31));
        expect((await kept(note.id)).map((copy) => [copy.reason, copy.body])).toEqual([
          ["publish", "Ready."],
          ["autosave", "Edited."],
        ]);
        // Readers still see what was published.
        expect((await getPublishedBySlug(db, "a-title"))?.body).toBe("Ready.");
      });
    });

    it("says where the note now stands against what readers see", async () => {
      const draft = await createNote(db, {});
      const live = await writtenNote("Public");
      await publishNote(db, { id: live.id, baseVersion: 1 });
      const asPublished = { title: "Public", summary: "About Public.", topic: null, project: null, body: "Body of Public." };

      const onDraft = await saveDraft(db, { id: draft.id, baseVersion: 1, fields: fields() });
      const edited = await saveDraft(db, { id: live.id, baseVersion: 1, fields: { ...asPublished, body: "Edited." } });
      const putBack = await saveDraft(db, { id: live.id, baseVersion: 2, fields: asPublished });

      expect(onDraft).toMatchObject({ ok: true, state: "draft" });
      expect(edited).toMatchObject({ ok: true, state: "changed" });
      // Typed and then undone: the version moved on twice, but readers see exactly this text.
      expect(putBack).toMatchObject({ ok: true, state: "published" });
      expect((await getNote(db, live.id))?.state).toBe("published");
      expect((await listNotes(db)).find((note) => note.id === live.id)?.state).toBe("published");
    });

    it("marks a published note as having changes readers have not seen", async () => {
      const note = await writtenNote("Public");
      await publishNote(db, { id: note.id, baseVersion: 1 });

      await saveDraft(db, { id: note.id, baseVersion: 1, fields: fields({ body: "Edited after publishing." }) });

      expect((await getNote(db, note.id))?.state).toBe("changed");
      expect((await getPublishedBySlug(db, "public"))?.body).toBe("Body of Public.");
    });
  });

  describe("listNotes", () => {
    it("lists every note for the studio, most recently edited first, with its state", async () => {
      const draft = await writtenNote("Only a draft");
      const live = await writtenNote("Live as written");
      const edited = await writtenNote("Live, then edited");
      const withdrawn = await writtenNote("Published once");
      for (const note of [live, edited, withdrawn]) await publishNote(db, { id: note.id, baseVersion: 1 });
      await db.update(notes).set({ title: "Live, then edited again", version: 2 }).where(eq(notes.id, edited.id));
      await db.update(notes).set({ publishedRevisionId: null }).where(eq(notes.id, withdrawn.id));
      const at = (minutes: number) => new Date(Date.UTC(2026, 11, 1, 10, minutes));
      for (const [note, minutes] of [[draft, 4], [live, 3], [edited, 2], [withdrawn, 1]] as const) {
        await db.update(notes).set({ updatedAt: at(minutes) }).where(eq(notes.id, note.id));
      }

      expect((await listNotes(db)).map((n) => [n.title, n.state, n.no])).toEqual([
        ["Only a draft", "draft", null],
        ["Live as written", "published", 1],
        ["Live, then edited again", "changed", 2],
        ["Published once", "draft", 3],
      ]);
    });

    it("is empty when there are no notes", async () => {
      expect(await listNotes(db)).toEqual([]);
    });
  });

  describe("getNote", () => {
    it("returns the working copy, not the published text", async () => {
      const note = await writtenNote("As written");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      await db.update(notes).set({ title: "Being rewritten", version: 2 }).where(eq(notes.id, note.id));

      expect(await getNote(db, note.id)).toMatchObject({
        id: note.id,
        slug: "as-written",
        title: "Being rewritten",
        body: "Body of As written.",
        version: 2,
        no: 1,
        state: "changed",
      });
    });

    it("finds nothing for an id that does not exist", async () => {
      expect(await getNote(db, missingId)).toBeUndefined();
    });
  });

  describe("a note's history", () => {
    const minute = (n: number) => new Date(Date.UTC(2026, 2, 1, 10, n));
    const text = (body: string, title = "A title"): DraftFields => ({
      title,
      summary: "A summary.",
      topic: "Systems",
      project: null,
      body,
    });
    const missingRevision = "00000000-0000-4000-8000-00000000000f" as RevisionId;

    /**
     * A note whose history holds "First." (kept at minute 5, when it was replaced) and
     * "Second." (published at minute 20), and whose text has been edited since ("Third.").
     */
    async function noteWithHistory() {
      const note = await createNote(db, {});
      await saveDraft(db, { id: note.id, baseVersion: 1, fields: text("First."), now: minute(0) });
      await saveDraft(db, { id: note.id, baseVersion: 2, fields: text("Second."), now: minute(5) });
      await publishNote(db, { id: note.id, baseVersion: 3, now: minute(20) });
      await saveDraft(db, { id: note.id, baseVersion: 3, fields: text("Third."), now: minute(21) });
      return note.id;
    }

    describe("listRevisions", () => {
      it("lists every copy, newest first, with when and why it was kept and which one readers see", async () => {
        const id = await noteWithHistory();

        expect(await listRevisions(db, id)).toEqual([
          { id: expect.any(String), reason: "publish", at: minute(20), title: "A title", published: true },
          { id: expect.any(String), reason: "autosave", at: minute(5), title: "A title", published: false },
        ]);
      });

      it("lists only the note's own copies", async () => {
        const id = await noteWithHistory();
        const other = await createNote(db, {});
        await saveDraft(db, { id: other.id, baseVersion: 1, fields: text("Elsewhere."), now: minute(0) });
        await saveDraft(db, { id: other.id, baseVersion: 2, fields: text("Elsewhere, later."), now: minute(1) });

        expect(await listRevisions(db, id)).toHaveLength(2);
        expect(await listRevisions(db, other.id)).toHaveLength(1);
      });

      it("lists no more than it is asked for, keeping the newest", async () => {
        const id = await noteWithHistory();

        expect(await listRevisions(db, id, 1)).toEqual([expect.objectContaining({ reason: "publish", at: minute(20) })]);
      });

      it("is empty for a note with no copies, and for a note that does not exist", async () => {
        expect(await listRevisions(db, (await createNote(db, {})).id)).toEqual([]);
        expect(await listRevisions(db, missingId)).toEqual([]);
      });
    });

    describe("getRevision", () => {
      it("returns the copy's text", async () => {
        const id = await noteWithHistory();
        const [, oldest] = await listRevisions(db, id);

        expect(await getRevision(db, id, oldest.id)).toMatchObject({
          id: oldest.id,
          reason: "autosave",
          at: minute(5),
          title: "A title",
          summary: "A summary.",
          topic: "Systems",
          project: null,
          body: "First.",
        });
      });

      it("finds nothing when the copy belongs to another note", async () => {
        const id = await noteWithHistory();
        const other = await createNote(db, {});
        const [copy] = await listRevisions(db, id);

        expect(await getRevision(db, other.id, copy.id)).toBeUndefined();
        expect(await getRevision(db, id, missingRevision)).toBeUndefined();
      });
    });

    describe("restoreRevision", () => {
      it("puts the copy's text back, and first keeps the text it replaces", async () => {
        const id = await noteWithHistory();
        const [, oldest] = await listRevisions(db, id);

        const result = await restoreRevision(db, { id, revisionId: oldest.id, baseVersion: 4, now: minute(30) });

        expect(result).toMatchObject({ ok: true, version: 5, savedAt: minute(30), slug: "a-title", state: "changed" });
        expect(await getNote(db, id)).toMatchObject({ body: "First.", version: 5, updatedAt: minute(30) });
        const [newest] = await listRevisions(db, id);
        expect(newest).toMatchObject({ reason: "restore", at: minute(30) });
        expect(await getRevision(db, id, newest.id)).toMatchObject({ body: "Third.", title: "A title" });
        expect(await listRevisions(db, id)).toHaveLength(3);
      });

      it("does not keep the replaced text a second time when the newest copy already holds it", async () => {
        const id = await noteWithHistory();
        const [published, oldest] = await listRevisions(db, id);
        // Back to exactly what was published, which the newest copy holds.
        await saveDraft(db, { id, baseVersion: 4, fields: text("Second."), now: minute(22) });

        const result = await restoreRevision(db, { id, revisionId: oldest.id, baseVersion: 5, now: minute(30) });

        expect(result).toMatchObject({ ok: true, version: 6 });
        expect((await listRevisions(db, id)).map((copy) => copy.id)).toEqual([published.id, oldest.id]);
      });

      it("is refused from a stale tab, and then changes nothing and keeps nothing", async () => {
        const id = await noteWithHistory();
        const [, oldest] = await listRevisions(db, id);

        const result = await restoreRevision(db, { id, revisionId: oldest.id, baseVersion: 3, now: minute(30) });

        expect(result).toEqual({ ok: false, reason: "conflict", currentVersion: 4 });
        expect(await getNote(db, id)).toMatchObject({ body: "Third.", version: 4 });
        expect(await listRevisions(db, id)).toHaveLength(2);
      });

      it("finds nothing for a missing note, a missing copy, or another note's copy", async () => {
        const id = await noteWithHistory();
        const other = await createNote(db, {});
        const [copy] = await listRevisions(db, id);
        const notFound = { ok: false, reason: "not-found" };

        expect(await restoreRevision(db, { id: missingId, revisionId: copy.id, baseVersion: 1 })).toEqual(notFound);
        expect(await restoreRevision(db, { id, revisionId: missingRevision, baseVersion: 4 })).toEqual(notFound);
        expect(await restoreRevision(db, { id: other.id, revisionId: copy.id, baseVersion: 1 })).toEqual(notFound);
        expect(await getNote(db, other.id)).toMatchObject({ body: "", version: 1 });
      });

      it("writes nothing when the note already holds the copy's text", async () => {
        const id = await noteWithHistory();
        const [published] = await listRevisions(db, id);
        await saveDraft(db, { id, baseVersion: 4, fields: text("Second."), now: minute(22) });

        const result = await restoreRevision(db, { id, revisionId: published.id, baseVersion: 5, now: minute(30) });

        expect(result).toMatchObject({ ok: true, version: 5, savedAt: minute(22), slug: "a-title", state: "published" });
        expect(await listRevisions(db, id)).toHaveLength(2);
      });

      it("leaves the public text alone until the note is published again", async () => {
        const id = await noteWithHistory();
        const [, oldest] = await listRevisions(db, id);

        await restoreRevision(db, { id, revisionId: oldest.id, baseVersion: 4, now: minute(30) });

        expect((await getPublishedBySlug(db, "a-title"))?.body).toBe("Second.");
      });

      it("says the note matches the public text after restoring the published copy", async () => {
        const id = await noteWithHistory();
        const [published] = await listRevisions(db, id);

        expect(await restoreRevision(db, { id, revisionId: published.id, baseVersion: 4, now: minute(30) })).toMatchObject({
          ok: true,
          state: "published",
        });
      });

      it("moves a never-published note's address to the restored title, and leaves a numbered note's alone", async () => {
        const draft = await createNote(db, {});
        await saveDraft(db, { id: draft.id, baseVersion: 1, fields: text("One.", "Old name"), now: minute(0) });
        await saveDraft(db, { id: draft.id, baseVersion: 2, fields: text("Two.", "New name"), now: minute(1) });
        const [copy] = await listRevisions(db, draft.id);

        expect(await restoreRevision(db, { id: draft.id, revisionId: copy.id, baseVersion: 3 })).toMatchObject({
          ok: true,
          slug: "old-name",
        });

        const numbered = await noteWithHistory();
        await saveDraft(db, { id: numbered, baseVersion: 4, fields: text("Four.", "Renamed since"), now: minute(22) });
        const oldest = (await listRevisions(db, numbered)).at(-1);
        if (!oldest) throw new Error("the note has no copies");
        expect(await restoreRevision(db, { id: numbered, revisionId: oldest.id, baseVersion: 5 })).toMatchObject({
          ok: true,
          slug: "a-title",
        });
      });
    });
  });

  describe("deleteNote", () => {
    const text = (body: string): DraftFields => ({ title: "A draft", summary: "", topic: null, project: null, body });
    const copiesOf = (id: NoteId) => db.select({ id: revisions.id }).from(revisions).where(eq(revisions.noteId, id));

    it("deletes a note that was never published, with every copy kept of it, and nothing else", async () => {
      const kept = await writtenNote("Staying");
      await saveDraft(db, { id: kept.id, baseVersion: 1, fields: text("Kept."), now: new Date(Date.UTC(2026, 2, 1)) });
      const draft = await createNote(db, {});
      await saveDraft(db, { id: draft.id, baseVersion: 1, fields: text("Going."), now: new Date(Date.UTC(2026, 2, 1)) });
      await saveDraft(db, { id: draft.id, baseVersion: 2, fields: text("Gone."), now: new Date(Date.UTC(2026, 2, 2)) });
      expect(await copiesOf(draft.id)).toHaveLength(1);

      expect(await deleteNote(db, { id: draft.id, baseVersion: 3 })).toEqual({ ok: true });

      expect(await getNote(db, draft.id)).toBeUndefined();
      expect(await copiesOf(draft.id)).toHaveLength(0);
      expect(await getNote(db, kept.id)).toMatchObject({ body: "Kept." });
      expect(await copiesOf(kept.id)).toHaveLength(1);
    });

    it("refuses a note that readers can see", async () => {
      const note = await writtenNote("Public");
      await publishNote(db, { id: note.id, baseVersion: 1 });

      expect(await deleteNote(db, { id: note.id, baseVersion: 1 })).toEqual({ ok: false, reason: "published" });

      expect(await getPublishedBySlug(db, note.slug)).toBeDefined();
      expect(await copiesOf(note.id)).toHaveLength(1);
    });

    it("refuses a note that has an entry number even when it is not public now", async () => {
      const note = await writtenNote("Once public");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      // Taken down again. Its number, and the addresses that were given out, stay.
      await db.update(notes).set({ publishedRevisionId: null }).where(eq(notes.id, note.id));

      expect(await deleteNote(db, { id: note.id, baseVersion: 1 })).toEqual({ ok: false, reason: "published" });
      expect(await getNote(db, note.id)).toMatchObject({ no: 1 });
    });

    it("refuses a delete made from an older version: that tab has not seen the text it would delete", async () => {
      const draft = await createNote(db, {});
      await saveDraft(db, { id: draft.id, baseVersion: 1, fields: text("Written in the other tab.") });

      expect(await deleteNote(db, { id: draft.id, baseVersion: 1 })).toEqual({
        ok: false,
        reason: "conflict",
        currentVersion: 2,
      });
      expect(await getNote(db, draft.id)).toMatchObject({ body: "Written in the other tab." });
    });

    it("says so when there is no such note", async () => {
      expect(await deleteNote(db, { id: missingId, baseVersion: 1 })).toEqual({ ok: false, reason: "not-found" });
    });
  });

  describe("the public reads", () => {
    it("list published notes only, newest number first", async () => {
      const first = await writtenNote("First");
      await writtenNote("Still a draft");
      const third = await writtenNote("Third");
      await publishNote(db, { id: first.id, baseVersion: 1 });
      await publishNote(db, { id: third.id, baseVersion: 1 });

      expect((await listPublished(db)).map((n) => [n.no, n.title])).toEqual([
        [2, "Third"],
        [1, "First"],
      ]);
    });

    it("serve the text as it was published, not the working copy", async () => {
      const note = await writtenNote("As published");
      const publishedAt = new Date("2026-12-01T10:00:00Z");
      await publishNote(db, { id: note.id, baseVersion: 1, now: publishedAt });
      await db.update(notes).set({ title: "Edited since", body: "Unfinished.", version: 2 }).where(eq(notes.id, note.id));

      expect(await getPublishedBySlug(db, note.slug)).toMatchObject({
        slug: "as-published",
        no: 1,
        title: "As published",
        summary: "About As published.",
        body: "Body of As published.",
        publishedAt,
        sample: false,
        minutes: 1,
      });
    });

    it("ignore revisions that were never published", async () => {
      const draft = await writtenNote("Draft with history");
      const live = await writtenNote("Live");
      await publishNote(db, { id: live.id, baseVersion: 1 });
      const unpublished = { reason: "autosave", summary: "Not for readers.", body: "Not for readers." } as const;
      await db.insert(revisions).values([
        { ...unpublished, noteId: draft.id, noteVersion: 1, title: "Draft with history" },
        { ...unpublished, noteId: live.id, noteVersion: 2, title: "Later edit" },
      ]);

      expect(await getPublishedBySlug(db, draft.slug)).toBeUndefined();
      expect((await listPublished(db)).map((n) => n.title)).toEqual(["Live"]);
    });

    it("serve nothing when a note points at one of its own unpublished revisions", async () => {
      const note = await writtenNote("Wrong pointer");
      await publishNote(db, { id: note.id, baseVersion: 1 });
      const [autosave] = await db
        .insert(revisions)
        .values({ noteId: note.id, reason: "autosave", noteVersion: 2, title: "Half done", summary: "No.", body: "No." })
        .returning();
      await db.update(notes).set({ publishedRevisionId: autosave.id }).where(eq(notes.id, note.id));

      expect(await getPublishedBySlug(db, note.slug)).toBeUndefined();
      expect(await listPublished(db)).toEqual([]);
    });

    it("find nothing at a draft's address or an unknown one", async () => {
      const draft = await writtenNote("Not yet");
      expect(await getPublishedBySlug(db, draft.slug)).toBeUndefined();
      expect(await getPublishedBySlug(db, "never-existed")).toBeUndefined();
    });
  });
});
