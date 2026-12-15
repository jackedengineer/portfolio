import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/db/database";
import { notes } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";
import { pageOf } from "@/lib/markdown";
import { drawInProcess } from "@/lib/markdown-inline";
import { RENDER_BUDGET_MS } from "@/lib/markdown-shared";
import { SIGN_IN_PATH } from "@/server/auth/paths";
import { BODY_LIMIT } from "@/server/notes/limits";
import {
  changeAddress,
  createNote,
  getNote,
  listPublished,
  listRedirects,
  listRevisions,
  publishNote,
  saveDraft,
} from "@/server/notes/notes";
import { PUBLISH_BUDGET_MS } from "@/server/notes/studio-render";
import { draw } from "@/server/render/draw";

const { Redirected, session, database, cache } = vi.hoisted(() => {
  /** Stands in for the framework's redirect, which works by throwing. */
  class Redirected extends Error {
    constructor(readonly to: string) {
      super(`redirected to ${to}`);
    }
  }
  return {
    Redirected,
    session: { owner: null as { id: string } | null },
    database: { current: null as Database | null, asked: 0 },
    /**
     * The cache tags the actions asked the framework to refresh at once, the
     * work they left for after the response, and the refreshes that work made.
     * `noLater` stands for a host that cannot run anything after the response.
     */
    cache: {
      refreshed: [] as string[],
      afterwards: [] as (() => Promise<void>)[],
      refreshedLater: [] as unknown[][],
      noLater: false,
    },
  };
});

vi.mock("next/cache", () => ({
  updateTag: (tag: string) => cache.refreshed.push(tag),
  revalidateTag: (...args: unknown[]) => cache.refreshedLater.push(args),
}));
vi.mock("next/server", () => ({
  after: (work: () => Promise<void>) => {
    if (cache.noLater) throw Object.assign(new Error("after() is not supported here"), { code: "E_NO_AFTER" });
    cache.afterwards.push(work);
  },
}));
vi.mock("server-only", () => ({}));
// The real drawing, watched: publishing has to hand it the shorter limit.
vi.mock("@/server/render/draw", async (original) => {
  const real = await original<typeof import("@/server/render/draw")>();
  return { ...real, draw: vi.fn(real.draw) };
});

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
}));
vi.mock("@/server/auth/session", () => ({ currentOwner: async () => session.owner }));
vi.mock("@/db/client", () => ({
  getDb: () => {
    database.asked += 1;
    return database.current;
  },
}));

import * as actions from "./actions";

describe("the studio's actions", async () => {
  const { db, close } = await createTestDatabase();
  database.current = db;
  afterAll(close);
  beforeEach(async () => {
    await emptyTables(db);
    database.asked = 0;
    cache.refreshed = [];
    cache.afterwards = [];
    cache.refreshedLater = [];
    cache.noLater = false;
    session.owner = null;
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  const noteCount = async () => (await db.select({ id: notes.id }).from(notes)).length;
  const logged = () => vi.mocked(console.info).mock.calls.map(([line]) => JSON.parse(String(line)));
  /** Everything written to the console, as one string, to search for text that must not be there. */
  const consoleText = () =>
    JSON.stringify([...vi.mocked(console.info).mock.calls, ...vi.mocked(console.error).mock.calls]);

  /*
    Runs against every export, so an action added later is covered without
    anyone remembering to add a test. An action answers a signed-out caller
    in one of two ways: it sends them to sign in, or, when a redirect would
    throw away text on screen, it returns { status: "signed-out" }.
  */
  it.each(Object.entries(actions))("%s refuses a signed-out caller before it reaches the database", async (_name, action) => {
    const run = action as (...input: unknown[]) => Promise<unknown>;
    const outcome = await run().then(
      (value) => value,
      (error: unknown) => error,
    );

    if (outcome instanceof Redirected) expect(outcome.to).toBe(SIGN_IN_PATH);
    else expect(outcome).toEqual({ status: "signed-out" });
    expect(database.asked).toBe(0);
    expect(await noteCount()).toBe(0);
  });

  describe("createNoteAction", () => {
    it("starts one draft for the owner and opens it", async () => {
      session.owner = { id: "owner" };

      const outcome = await actions.createNoteAction().catch((error: unknown) => error);

      const [note] = await db.select({ id: notes.id }).from(notes);
      expect(await noteCount()).toBe(1);
      expect(outcome).toBeInstanceOf(Redirected);
      expect((outcome as InstanceType<typeof Redirected>).to).toBe(`/studio/notes/${note.id}`);
    });

    it("logs the new note's id", async () => {
      session.owner = { id: "owner" };
      await expect(actions.createNoteAction()).rejects.toBeInstanceOf(Redirected);

      const [note] = await db.select({ id: notes.id }).from(notes);
      expect(logged()).toEqual([expect.objectContaining({ event: "note.created", note: note.id })]);
    });
  });

  describe("saveDraftAction", () => {
    const SECRET = "TEXT-THAT-MUST-NOT-BE-LOGGED";
    const fields = { title: "A title", summary: "A summary.", topic: null, project: null, body: `Body. ${SECRET}` };

    async function draft() {
      const note = await createNote(db, {});
      session.owner = { id: "owner" };
      return note;
    }

    it("saves for the owner and says which version the text is now", async () => {
      const note = await draft();

      const outcome = await actions.saveDraftAction({ id: note.id, baseVersion: 1, fields });

      expect(outcome).toEqual({
        status: "saved",
        version: 2,
        savedAt: expect.any(Date),
        slug: "a-title",
        state: "draft",
        no: null,
        addressChosen: false,
      });
      expect(await getNote(db, note.id)).toMatchObject({ body: fields.body, version: 2 });
      expect(logged()).toEqual([expect.objectContaining({ event: "note.save", note: note.id, outcome: "saved" })]);
      expect(consoleText()).not.toContain(SECRET);
    });

    it("refuses a save from a stale tab and overwrites nothing", async () => {
      const note = await draft();
      await actions.saveDraftAction({ id: note.id, baseVersion: 1, fields: { ...fields, body: "From the other tab." } });

      const outcome = await actions.saveDraftAction({ id: note.id, baseVersion: 1, fields });

      expect(outcome).toEqual({ status: "conflict" });
      expect((await getNote(db, note.id))?.body).toBe("From the other tab.");
      expect(logged().at(-1)).toMatchObject({ event: "note.save", note: note.id, outcome: "conflict" });
    });

    it("says so when the note is gone", async () => {
      await draft();
      const gone = "00000000-0000-4000-8000-000000000000";
      expect(await actions.saveDraftAction({ id: gone, baseVersion: 1, fields })).toEqual({ status: "not-found" });
    });

    it("refuses input that is too long before it reaches the database, and logs none of it", async () => {
      const note = await draft();
      const body = SECRET.repeat(10_000);

      const outcome = await actions.saveDraftAction({ id: note.id, baseVersion: 1, fields: { ...fields, body } });

      expect(outcome).toEqual({ status: "invalid" });
      expect(database.asked).toBe(0);
      expect(logged()).toEqual([expect.objectContaining({ event: "note.save", outcome: "invalid", fields: "fields.body" })]);
      expect(consoleText()).not.toContain(SECRET);
    });

    it("refuses input of the wrong shape", async () => {
      await draft();
      expect(await actions.saveDraftAction("not an object")).toEqual({ status: "invalid" });
      expect(await actions.saveDraftAction(undefined)).toEqual({ status: "invalid" });
    });

    it("answers a database failure with a plain refusal, and logs its code but not its message", async () => {
      const note = await draft();
      // Drizzle's error for a failed query quotes the query's values, which here are the note's text.
      const failure = new Error(`Failed query: update "note" set "body" = $1\nparams: ${fields.body}`, {
        cause: Object.assign(new Error(`value too long: ${fields.body}`), { code: "57014" }),
      });
      database.current = {
        transaction: () => Promise.reject(failure),
      } as unknown as Database;

      const outcome = await actions.saveDraftAction({ id: note.id, baseVersion: 1, fields }).finally(() => {
        database.current = db;
      });

      expect(outcome).toEqual({ status: "failed" });
      expect(logged()).toEqual([
        expect.objectContaining({ event: "note.save", note: note.id, outcome: "failed", code: "57014" }),
      ]);
      expect(consoleText()).not.toContain(SECRET);
    });
  });

  describe("previewAction", () => {
    const body = "## A heading\n\nSome **text**.\n\n:::tldr\nThe point.\n:::\n\n:::aside\nan aside\n:::\n\n```ts\nconst one = 1;\n```\n";

    it("renders the text exactly as the public page would", async () => {
      session.owner = { id: "owner" };

      const outcome = await actions.previewAction({ body });

      if (outcome.status !== "rendered") throw new Error(`expected a rendering, got "${outcome.status}"`);
      const drawn = await drawInProcess(body);
      if (drawn.status !== "drawn") throw new Error(drawn.status);
      expect(renderToStaticMarkup(outcome.content)).toBe(renderToStaticMarkup(pageOf(drawn.drawing).content));
      expect(renderToStaticMarkup(outcome.content)).toContain('class="note-tldr"');
    });

    it("reads and writes nothing in the database", async () => {
      session.owner = { id: "owner" };
      await actions.previewAction({ body });
      expect(database.asked).toBe(0);
    });

    it("answers that the text is too heavy when the renderer gives up on it, and logs none of it", async () => {
      session.owner = { id: "owner" };
      const heavy = `${">".repeat(150)} TEXT-THAT-MUST-NOT-BE-LOGGED`;

      expect(await actions.previewAction({ body: heavy })).toEqual({ status: "too-heavy" });

      expect(logged()).toEqual([
        expect.objectContaining({ event: "note.render", outcome: "too-heavy", why: "too-deep", length: heavy.length }),
      ]);
      expect(consoleText()).not.toContain("TEXT-THAT-MUST-NOT-BE-LOGGED");
    });

    it.each([
      ["text over the limit", { body: "a".repeat(BODY_LIMIT + 1) }],
      ["text that is not text", { body: 5 }],
      ["a key it does not know", { body, id: "x" }],
      ["nothing", undefined],
    ])("refuses %s", async (_name, input) => {
      session.owner = { id: "owner" };
      expect(await actions.previewAction(input)).toEqual({ status: "invalid" });
    });
  });

  describe("the history actions", () => {
    const minute = (n: number) => new Date(Date.UTC(2026, 2, 1, 10, n));
    const text = (body: string) => ({ title: "A title", summary: "A summary.", topic: null, project: null, body });
    const unknown = "00000000-0000-4000-8000-00000000000f";

    /** A note with one kept copy ("**First.**") and newer text in the editor ("Second."), at version 3. */
    async function noteWithACopy() {
      const note = await createNote(db, {});
      await saveDraft(db, { id: note.id, baseVersion: 1, fields: text("**First.**"), now: minute(0) });
      await saveDraft(db, { id: note.id, baseVersion: 2, fields: text("Second."), now: minute(1) });
      const [copy] = await listRevisions(db, note.id);
      session.owner = { id: "owner" };
      return { id: note.id, revisionId: copy.id };
    }

    it("lists a note's copies", async () => {
      const { id, revisionId } = await noteWithACopy();

      expect(await actions.listRevisionsAction({ id })).toEqual({
        status: "listed",
        revisions: [{ id: revisionId, reason: "autosave", at: minute(1), title: "A title", published: false }],
      });
    });

    it("shows a copy rendered as the public page would render it", async () => {
      const { id, revisionId } = await noteWithACopy();

      const outcome = await actions.revisionAction({ id, revisionId });

      if (outcome.status !== "found") throw new Error(`expected the copy, got "${outcome.status}"`);
      expect(outcome.revision).toMatchObject({ id: revisionId, reason: "autosave", at: minute(1), title: "A title" });
      expect(renderToStaticMarkup(outcome.revision.content)).toBe("<p><strong>First.</strong></p>");
    });

    it("answers with a copy whose text is too heavy to draw, without the drawing, so it can still be restored", async () => {
      const note = await createNote(db, {});
      await saveDraft(db, { id: note.id, baseVersion: 1, fields: text(`${">".repeat(150)} deep`), now: minute(0) });
      await saveDraft(db, { id: note.id, baseVersion: 2, fields: text("Shallow again."), now: minute(1) });
      const [copy] = await listRevisions(db, note.id);
      session.owner = { id: "owner" };

      const outcome = await actions.revisionAction({ id: note.id, revisionId: copy.id });

      if (outcome.status !== "found") throw new Error(`expected the copy, got "${outcome.status}"`);
      expect(outcome.revision).toMatchObject({ id: copy.id, title: "A title", content: null });
      expect(await actions.restoreRevisionAction({ id: note.id, revisionId: copy.id, baseVersion: 3 })).toEqual({
        status: "restored",
      });
    });

    it("finds no copy under another note's id", async () => {
      const { revisionId } = await noteWithACopy();
      const other = await createNote(db, {});

      expect(await actions.revisionAction({ id: other.id, revisionId })).toEqual({ status: "not-found" });
      expect(await actions.restoreRevisionAction({ id: other.id, revisionId, baseVersion: 1 })).toEqual({
        status: "not-found",
      });
    });

    it("restores a copy and logs it", async () => {
      const { id, revisionId } = await noteWithACopy();

      const outcome = await actions.restoreRevisionAction({ id, revisionId, baseVersion: 3 });

      expect(outcome).toEqual({ status: "restored" });
      expect(await getNote(db, id)).toMatchObject({ body: "**First.**", version: 4 });
      expect(logged()).toEqual([
        expect.objectContaining({ event: "note.restore", note: id, revision: revisionId, outcome: "restored" }),
      ]);
      expect(consoleText()).not.toContain("First.");
    });

    it("refuses a restore from a stale tab", async () => {
      const { id, revisionId } = await noteWithACopy();

      expect(await actions.restoreRevisionAction({ id, revisionId, baseVersion: 2 })).toEqual({ status: "conflict" });
      expect((await getNote(db, id))?.body).toBe("Second.");
    });

    it.each([
      ["listRevisionsAction", { id: "not-a-uuid" }],
      ["listRevisionsAction", { id: unknown, extra: true }],
      ["revisionAction", { id: unknown }],
      ["revisionAction", { id: unknown, revisionId: "nope" }],
      ["restoreRevisionAction", { id: unknown, revisionId: unknown }],
      ["restoreRevisionAction", { id: unknown, revisionId: unknown, baseVersion: 0 }],
      ["restoreRevisionAction", undefined],
    ] as const)("%s refuses malformed input %#", async (name, input) => {
      session.owner = { id: "owner" };
      expect(await actions[name](input)).toEqual({ status: "invalid" });
      expect(database.asked).toBe(0);
    });
  });
  describe("the publishing actions", () => {
    const TITLE = "A title that must not reach the log";
    const gone = "00000000-0000-4000-8000-00000000000f";

    /** A note with enough text to publish, at version 1. */
    async function writtenNote(body = "A body.") {
      const note = await createNote(db, { title: TITLE });
      await db.update(notes).set({ summary: "A summary.", body });
      return note;
    }

    describe("publishAction", () => {
      it("makes the note public for the owner, refreshes the public pages, and logs which note it was", async () => {
        const note = await writtenNote();
        session.owner = { id: "owner" };

        expect(await actions.publishAction({ id: note.id, baseVersion: 1 })).toEqual({ status: "published", no: 1 });

        expect((await listPublished(db)).map((published) => published.title)).toEqual([TITLE]);
        expect(cache.refreshed).toEqual(["notes"]);
        expect(logged()).toEqual([
          expect.objectContaining({ event: "note.publish", note: note.id, outcome: "published", no: 1 }),
        ]);
        expect(consoleText()).not.toContain(TITLE);
      });

      it("says which fields are missing, and publishes nothing", async () => {
        const note = await createNote(db, { title: TITLE });
        session.owner = { id: "owner" };

        expect(await actions.publishAction({ id: note.id, baseVersion: 1 })).toEqual({
          status: "incomplete",
          missing: ["summary", "body"],
        });

        expect(await listPublished(db)).toEqual([]);
        expect(cache.refreshed).toEqual([]);
      });

      it("refuses a publish from a tab that has not seen the note's newest text", async () => {
        const note = await writtenNote();
        await saveDraft(db, {
          id: note.id,
          baseVersion: 1,
          fields: { title: TITLE, summary: "A summary.", topic: null, project: null, body: "Written in the other tab." },
        });
        session.owner = { id: "owner" };

        expect(await actions.publishAction({ id: note.id, baseVersion: 1 })).toEqual({ status: "conflict" });

        expect(await listPublished(db)).toEqual([]);
        expect(cache.refreshed).toEqual([]);
      });

      it("refuses text a public page could not draw, so no reader meets a page that fails", async () => {
        const note = await writtenNote(`${">".repeat(150)} deep`);
        session.owner = { id: "owner" };

        expect(await actions.publishAction({ id: note.id, baseVersion: 1 })).toEqual({ status: "too-heavy" });

        expect(await listPublished(db)).toEqual([]);
        expect(cache.refreshed).toEqual([]);
        expect(logged()).toContainEqual(
          expect.objectContaining({ event: "note.publish", note: note.id, outcome: "too-heavy" }),
        );
      });

      it("draws the note first in half the time a public page allows, so one that passes has room to spare", async () => {
        const note = await writtenNote("Drawn before it is public.");
        session.owner = { id: "owner" };
        vi.mocked(draw).mockClear();

        await actions.publishAction({ id: note.id, baseVersion: 1 });

        expect(vi.mocked(draw).mock.calls).toEqual([["Drawn before it is public.", { withinMs: PUBLISH_BUDGET_MS }]]);
        expect(PUBLISH_BUDGET_MS).toBeLessThanOrEqual(RENDER_BUDGET_MS / 2);
      });

      it("says so when the note is gone", async () => {
        session.owner = { id: "owner" };
        expect(await actions.publishAction({ id: gone, baseVersion: 1 })).toEqual({ status: "not-found" });
      });

      it.each([
        ["no version", { id: gone }],
        ["a field it does not take", { id: gone, baseVersion: 1, no: 7 }],
        ["an id that is not one", { id: "seven", baseVersion: 1 }],
      ])("refuses %s", async (_name, input) => {
        session.owner = { id: "owner" };
        expect(await actions.publishAction(input)).toEqual({ status: "invalid" });
        expect(database.asked).toBe(0);
      });
    });

    /** Public, with a change waiting, so that publishing, unpublishing and moving each have something to do. */
    async function publicWithAChange() {
      const note = await writtenNote();
      await publishNote(db, { id: note.id, baseVersion: 1 });
      await saveDraft(db, {
        id: note.id,
        baseVersion: 1,
        fields: { title: TITLE, summary: "A summary.", topic: null, project: null, body: "Changed." },
      });
      session.owner = { id: "owner" };
      return note;
    }
    const CHANGES: [string, (id: string) => Promise<{ status: string }>][] = [
      ["publishing", (id) => actions.publishAction({ id, baseVersion: 2 })],
      ["unpublishing", (id) => actions.unpublishAction({ id })],
      ["moving", (id) => actions.changeAddressAction({ id, address: "elsewhere" })],
    ];

    /*
      A public page that was being rebuilt when the change landed is stored
      after the refresh, holding the note as it was. Found in the browser tests:
      a note unpublished at that moment stayed public. So each change refreshes
      the pages once more, when any such rebuild has had time to finish.

      Once, and not sooner: the framework acts on a refresh asked for after the
      response only when all the work left for then is done. Two were asked for
      here at first, at two seconds and at six, and only the last was ever sent.
    */
    it.each(CHANGES)("%s refreshes the public pages once more, six seconds later", async (_name, run) => {
      const note = await publicWithAChange();
      vi.useFakeTimers();
      try {
        expect((await run(note.id)).status).toMatch(/^(published|unpublished|moved)$/);
        expect(cache.refreshed).toEqual(["notes"]);
        expect(cache.afterwards).toHaveLength(1);

        const later = cache.afterwards[0]();
        // Later than the four seconds a page's text is allowed to take to draw.
        await vi.advanceTimersByTimeAsync(RENDER_BUDGET_MS + 1_900);
        expect(cache.refreshedLater).toEqual([]);
        await vi.advanceTimersByTimeAsync(200);
        await later;
        expect(cache.refreshedLater).toEqual([["notes", { expire: 0 }]]);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    /*
      By now the change is stored. An answer of "could not publish" would be
      untrue, and "could not unpublish, so it is still public" worse.
    */
    it.each(CHANGES)("%s still answers with what happened when the later refresh cannot be arranged", async (_name, run) => {
      const note = await publicWithAChange();
      cache.noLater = true;

      expect((await run(note.id)).status).toMatch(/^(published|unpublished|moved)$/);

      expect(cache.refreshed).toEqual(["notes"]);
      expect(logged()).toContainEqual(
        expect.objectContaining({ event: "notes.refresh", note: note.id, outcome: "failed", code: "E_NO_AFTER" }),
      );
    });

    it("leaves nothing for later when nothing changed for readers", async () => {
      session.owner = { id: "owner" };
      await actions.unpublishAction({ id: gone });
      await actions.publishAction({ id: gone, baseVersion: 1 });
      expect(cache.afterwards).toEqual([]);
    });

    describe("unpublishAction", () => {
      it("takes the note away from readers and refreshes the public pages", async () => {
        const note = await writtenNote();
        await publishNote(db, { id: note.id, baseVersion: 1 });
        session.owner = { id: "owner" };

        expect(await actions.unpublishAction({ id: note.id })).toEqual({ status: "unpublished" });

        expect(await listPublished(db)).toEqual([]);
        expect(cache.refreshed).toEqual(["notes"]);
        expect(logged()).toEqual([
          expect.objectContaining({ event: "note.unpublish", note: note.id, outcome: "unpublished" }),
        ]);
      });

      it("says so when the note is gone, and refreshes nothing", async () => {
        session.owner = { id: "owner" };
        expect(await actions.unpublishAction({ id: gone })).toEqual({ status: "not-found" });
        expect(cache.refreshed).toEqual([]);
      });
    });

    describe("changeAddressAction", () => {
      it("moves the note to the address as typed, tidied into one, and refreshes the public pages", async () => {
        const note = await writtenNote();
        await publishNote(db, { id: note.id, baseVersion: 1 });
        session.owner = { id: "owner" };

        expect(await actions.changeAddressAction({ id: note.id, address: "  A Shorter Address! " })).toEqual({
          status: "moved",
          slug: "a-shorter-address",
        });

        expect(await listRedirects(db)).toEqual([
          { from: "a-title-that-must-not-reach-the-log", to: "a-shorter-address" },
        ]);
        expect(cache.refreshed).toEqual(["notes"]);
        expect(logged()).toEqual([expect.objectContaining({ event: "note.address", note: note.id, outcome: "moved" })]);
        // The address of a draft is made from its title, so no address is logged at all.
        expect(consoleText()).not.toContain("a-shorter-address");
      });

      it("refuses an address another note has, and refreshes nothing", async () => {
        const note = await writtenNote();
        const other = await createNote(db, { title: "Other" });
        await changeAddress(db, { id: other.id, slug: "wanted" });
        session.owner = { id: "owner" };

        expect(await actions.changeAddressAction({ id: note.id, address: "wanted" })).toEqual({ status: "taken" });

        expect(await getNote(db, note.id)).toMatchObject({ slug: "a-title-that-must-not-reach-the-log" });
        expect(cache.refreshed).toEqual([]);
      });

      it("refuses an address the note itself has left, and refreshes nothing", async () => {
        const note = await writtenNote();
        await publishNote(db, { id: note.id, baseVersion: 1 });
        await changeAddress(db, { id: note.id, slug: "moved-on" });
        session.owner = { id: "owner" };

        expect(await actions.changeAddressAction({ id: note.id, address: "A title that must not reach the log" })).toEqual({
          status: "left",
        });

        expect(await getNote(db, note.id)).toMatchObject({ slug: "moved-on" });
        expect(cache.refreshed).toEqual([]);
        expect(logged()).toEqual([expect.objectContaining({ event: "note.address", note: note.id, outcome: "left" })]);
      });

      it.each([
        ["an address with no letter or digit in it", { address: "?!" }],
        ["an empty address", { address: "" }],
        ["an address longer than a title", { address: "a".repeat(201) }],
        ["no address", {}],
      ])("refuses %s", async (_name, input) => {
        const note = await writtenNote();
        session.owner = { id: "owner" };

        expect(await actions.changeAddressAction({ id: note.id, ...input })).toEqual({ status: "invalid" });

        expect(await getNote(db, note.id)).toMatchObject({ addressChosen: false });
      });

      it("says so when the note is gone", async () => {
        session.owner = { id: "owner" };
        expect(await actions.changeAddressAction({ id: gone, address: "anywhere" })).toEqual({ status: "not-found" });
      });
    });
  });

  describe("deleteNoteAction", () => {
    const TITLE = "A title that must not reach the log";

    it("deletes a draft for the owner and logs which note it was, not what it said", async () => {
      const note = await createNote(db, { title: TITLE });
      session.owner = { id: "owner" };

      expect(await actions.deleteNoteAction({ id: note.id, baseVersion: 1 })).toEqual({ status: "deleted" });

      expect(await noteCount()).toBe(0);
      expect(logged()).toEqual([expect.objectContaining({ event: "note.delete", note: note.id, outcome: "deleted" })]);
      expect(consoleText()).not.toContain(TITLE);
    });

    it("refuses a note that has been published, and deletes nothing", async () => {
      const note = await createNote(db, { title: TITLE });
      await db.update(notes).set({ summary: "A summary.", body: "A body." });
      await publishNote(db, { id: note.id, baseVersion: 1 });
      session.owner = { id: "owner" };

      expect(await actions.deleteNoteAction({ id: note.id, baseVersion: 1 })).toEqual({ status: "published" });

      expect(await noteCount()).toBe(1);
      expect(logged()).toEqual([expect.objectContaining({ event: "note.delete", note: note.id, outcome: "published" })]);
    });

    it("says so when the note is already gone", async () => {
      session.owner = { id: "owner" };
      const gone = "00000000-0000-4000-8000-00000000000f";

      expect(await actions.deleteNoteAction({ id: gone, baseVersion: 1 })).toEqual({ status: "not-found" });
    });

    it("refuses a delete from a tab that has not seen the note's newest text", async () => {
      const note = await createNote(db, { title: TITLE });
      await saveDraft(db, {
        id: note.id,
        baseVersion: 1,
        fields: { title: TITLE, summary: "", topic: null, project: null, body: "Written in the other tab." },
      });
      session.owner = { id: "owner" };

      expect(await actions.deleteNoteAction({ id: note.id, baseVersion: 1 })).toEqual({ status: "conflict" });

      expect(await noteCount()).toBe(1);
      expect(logged()).toEqual([expect.objectContaining({ event: "note.delete", note: note.id, outcome: "conflict" })]);
    });

    it.each([
      undefined,
      {},
      { id: "not-a-uuid", baseVersion: 1 },
      { id: "00000000-0000-4000-8000-00000000000f" },
      { id: "00000000-0000-4000-8000-00000000000f", baseVersion: 0 },
      { id: "00000000-0000-4000-8000-00000000000f", baseVersion: 1, force: true },
    ])(
      "refuses malformed input %#",
      async (input) => {
        await createNote(db, { title: TITLE });
        session.owner = { id: "owner" };

        expect(await actions.deleteNoteAction(input)).toEqual({ status: "invalid" });
        expect(database.asked).toBe(0);
        expect(await noteCount()).toBe(1);
      },
    );

    it("answers a database failure with a plain refusal, and logs its code but not its message", async () => {
      const note = await createNote(db, { title: TITLE });
      session.owner = { id: "owner" };
      const failure = new Error(`Failed query: delete from "note"\nparams: ${TITLE}`, {
        cause: Object.assign(new Error(`could not delete ${TITLE}`), { code: "57014" }),
      });
      database.current = {
        delete: () => {
          throw failure;
        },
      } as unknown as Database;

      const outcome = await actions.deleteNoteAction({ id: note.id, baseVersion: 1 }).finally(() => {
        database.current = db;
      });

      expect(outcome).toEqual({ status: "failed" });
      expect(logged()).toEqual([
        expect.objectContaining({ event: "note.delete", note: note.id, outcome: "failed", code: "57014" }),
      ]);
      expect(consoleText()).not.toContain(TITLE);
      expect(await noteCount()).toBe(1);
    });
  });
});
