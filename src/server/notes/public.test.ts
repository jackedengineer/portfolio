import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestDatabase, emptyTables } from "@/db/testing";

import { changeAddress, createNote, publishNote, saveDraft } from "./notes";

vi.mock("server-only", () => ({}));

const { db, close } = await createTestDatabase();
vi.mock("@/db/client", () => ({ getDb: () => db }));

/*
  Next.js stores what unstable_cache returns as JSON and gives back the parsed copy, so this stand-in does
  the same and records how each read asked to be cached.
*/
const cached: { keyParts?: string[]; options?: { tags?: string[]; revalidate?: number | false } }[] = [];
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => Promise<unknown>, keyParts?: string[], options?: { tags?: string[]; revalidate?: number | false }) => {
      cached.push({ keyParts, options });
      return async (...args: unknown[]) => JSON.parse(JSON.stringify(await fn(...args)));
    },
}));

const { movedTo, publishedNote, publishedNotes } = await import("./public");

afterAll(close);

async function publish(title: string) {
  const note = await createNote(db, { title });
  const saved = await saveDraft(db, { id: note.id, baseVersion: note.version, fields: { title, summary: "S", topic: null, project: null, body: "Body." } });
  if (!saved.ok) throw new Error("seed");
  const published = await publishNote(db, { id: note.id, baseVersion: saved.version });
  if (!published.ok) throw new Error("seed");
  return { ...note, version: saved.version };
}

describe("the public reads", () => {
  beforeEach(() => emptyTables(db));

  it("are each cached under the notes tag, refreshed every 300 seconds", () => {
    expect(cached.length).toBeGreaterThan(0);
    for (const read of cached) expect(read.options).toEqual({ tags: ["notes"], revalidate: 300 });
    const keys = cached.map((read) => JSON.stringify(read.keyParts));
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
});
