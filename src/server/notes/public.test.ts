import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { NoteId } from "@/db/ids";
import { createTestDatabase, emptyTables } from "@/db/testing";

import { changeAddress, createNote, publishNote, saveDraft } from "./notes";

vi.mock("server-only", () => ({}));

const { db, close } = await createTestDatabase();
vi.mock("@/db/client", () => ({ getDb: () => db }));

/*
  A stand-in for unstable_cache that behaves as Next.js 16.4.6 does in the ways these reads depend on:
  - it keeps a result under its key parts and arguments, and gives back the parsed JSON copy;
  - a cached function called from inside another one's callback skips the cache and runs afresh;
  - a callback that throws keeps nothing.
  It also records how each read asked to be cached. `forget()` empties it, as a refresh of the tag would.
*/
type Options = { tags?: string[]; revalidate?: number | false };
const cached: { keyParts?: string[]; options?: Options }[] = [];
const kept = new Map<string, unknown>();
let inside = 0;
const forget = () => kept.clear();
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>, keyParts?: string[], options?: Options) => {
    cached.push({ keyParts, options });
    return async (...args: unknown[]) => {
      const key = JSON.stringify([keyParts, args]);
      if (inside === 0 && kept.has(key)) return JSON.parse(JSON.stringify(kept.get(key)));
      inside += 1;
      try {
        const value = await fn(...args);
        if (inside === 1) kept.set(key, value);
        return JSON.parse(JSON.stringify(value));
      } finally {
        inside -= 1;
      }
    };
  },
}));

/** The drawing Worker, standing in: the drawing names the text it was given. */
const draw = vi.fn(async (body: string) => ({
  status: "drawn" as const,
  drawing: { tree: { type: "root" as const, children: [{ type: "text" as const, value: body }] }, toc: [] },
}));
vi.mock("@/server/render/draw", () => ({ draw: (body: string) => draw(body) }));

const { movedTo, publishedNote, publishedNotes, renderedNote } = await import("./public");

afterAll(close);

async function publish(title: string, body = "Body.") {
  const note = await createNote(db, { title });
  return republish({ ...note }, title, body);
}

async function republish(note: { id: NoteId; slug: string; version: number }, title: string, body: string) {
  const saved = await saveDraft(db, { id: note.id, baseVersion: note.version, fields: { title, summary: "S", topic: null, project: null, body } });
  if (!saved.ok) throw new Error("seed");
  const published = await publishNote(db, { id: note.id, baseVersion: saved.version });
  if (!published.ok) throw new Error("seed");
  return { ...note, version: saved.version };
}

describe("the public reads", () => {
  beforeEach(async () => {
    await emptyTables(db);
    forget();
    draw.mockClear();
  });

  it("of the lists are each cached under the notes tag, refreshed every 300 seconds", () => {
    const lists = cached.filter((read) => read.keyParts?.[0] !== "public.drawing");
    expect(lists.length).toBeGreaterThan(0);
    for (const read of lists) expect(read.options).toEqual({ tags: ["notes"], revalidate: 300 });
    const keys = lists.map((read) => JSON.stringify(read.keyParts));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("give back real dates after the cache's round trip through JSON", async () => {
    await publish("Dated");
    const [note] = await publishedNotes();
    expect(note.publishedAt).toBeInstanceOf(Date);
    expect(note.updatedAt).toBeInstanceOf(Date);
    expect((await publishedNote(note.slug))?.publishedAt).toBeInstanceOf(Date);
  });

  it("find a moved note's new address", async () => {
    const note = await publish("Before");
    const moved = await changeAddress(db, { id: note.id, slug: "after" });
    if (!moved.ok) throw new Error("seed");
    expect(await movedTo(note.slug)).toBe("after");
  });

  describe("renderedNote", () => {
    it("draws the published text once, kept under its address and the version readers see", async () => {
      const note = await publish("Drawn", "First text.");
      expect((await renderedNote(note.slug))?.note.slug).toBe(note.slug);
      await renderedNote(note.slug);
      expect(draw.mock.calls).toEqual([["First text."]]);
      const drawing = cached.filter((read) => read.keyParts?.[0] === "public.drawing").at(-1);
      expect(drawing?.keyParts).toEqual(["public.drawing", note.slug, (await publishedNote(note.slug))?.updatedAt.toISOString()]);
      expect(drawing?.options).toEqual({ revalidate: false });
    });

    it("draws the new text after a publish refreshes the list", async () => {
      const note = await publish("Twice", "First text.");
      await renderedNote(note.slug);
      await republish(note, "Twice", "Second text.");
      forget();
      await renderedNote(note.slug);
      expect(draw.mock.calls).toEqual([["First text."], ["Second text."]]);
    });

    it("draws the text of the list it was given, even when the database has moved on", async () => {
      // A reader's list is from the cache while a republish has already landed: the module-4 race, or a
      // refresh that failed. The page must show the note it found, never turn it into "not found".
      const note = await publish("Raced", "Old text.");
      await publishedNotes();
      await republish(note, "Raced", "New text.");
      const page = await renderedNote(note.slug);
      expect(page?.note.slug).toBe(note.slug);
      expect(draw.mock.calls).toEqual([["Old text."]]);
    });

    it("keeps nothing when the drawing fails, so the next visit tries again", async () => {
      const note = await publish("Fails", "Some text.");
      draw.mockResolvedValueOnce({ status: "too-heavy" } as never);
      await expect(renderedNote(note.slug)).rejects.toThrow();
      expect((await renderedNote(note.slug))?.note.slug).toBe(note.slug);
      expect(draw).toHaveBeenCalledTimes(2);
    });

    it("is undefined for an address with no published note", async () => {
      expect(await renderedNote("nothing-here")).toBeUndefined();
      expect(draw).not.toHaveBeenCalled();
    });
  });
});
