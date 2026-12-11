import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { notes, redirects, revisions } from "./schema";
import { createTestDatabase, emptyTables } from "./testing";

/** The name of the constraint a failed statement broke, or undefined if it broke none. */
function constraintOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("constraint" in error && typeof error.constraint === "string") return error.constraint;
  return "cause" in error ? constraintOf(error.cause) : undefined;
}

async function brokenConstraint(statement: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await statement;
  } catch (error) {
    return constraintOf(error) ?? `no constraint: ${String(error)}`;
  }
  return undefined;
}

describe("the notes tables", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(() => emptyTables(db));

  const revisionOf = (noteId: (typeof notes.$inferSelect)["id"]) =>
    ({ noteId, reason: "publish", noteVersion: 1, title: "T", summary: "S", body: "B" }) as const;

  it("stores a new note as an unnumbered draft at version 1", async () => {
    const [note] = await db.insert(notes).values({ slug: "a-draft" }).returning();
    expect(note).toMatchObject({ slug: "a-draft", version: 1, no: null, publishedRevisionId: null, sample: false });
  });

  it("refuses a note that points at a published revision but has no entry number", async () => {
    const [note] = await db.insert(notes).values({ slug: "a-note" }).returning();
    const [revision] = await db.insert(revisions).values(revisionOf(note.id)).returning();
    const publish = (extra: object) =>
      db.update(notes).set({ publishedRevisionId: revision.id, ...extra }).where(eq(notes.id, note.id));

    expect(await brokenConstraint(publish({}))).toBe("note_published_is_numbered_and_dated");
    expect(await brokenConstraint(publish({ no: 1 }))).toBe("note_published_is_numbered_and_dated");
    expect(await brokenConstraint(publish({ no: 1, firstPublishedAt: new Date() }))).toBeUndefined();
  });

  it("refuses two notes with the same address", async () => {
    await db.insert(notes).values({ slug: "same" });
    expect(await brokenConstraint(db.insert(notes).values({ slug: "same" }))).toBe("note_slug_unique");
  });

  it("refuses two notes with the same entry number", async () => {
    await db.insert(notes).values({ slug: "one", no: 7 });
    expect(await brokenConstraint(db.insert(notes).values({ slug: "two", no: 7 }))).toBe("note_no_unique");
  });

  it.each(["Capital", "two words", "-leading", "trailing-", "double--hyphen", ""])(
    "refuses the address %j",
    async (slug) => {
      expect(await brokenConstraint(db.insert(notes).values({ slug }))).toBe("note_slug_is_hyphenated_words");
    },
  );

  it("removes a note's revisions and redirects with the note", async () => {
    const [note] = await db.insert(notes).values({ slug: "going" }).returning();
    await db.insert(revisions).values(revisionOf(note.id));
    await db.insert(redirects).values({ fromSlug: "old-address", noteId: note.id });

    await db.delete(notes).where(eq(notes.id, note.id));

    expect(await db.select().from(revisions)).toEqual([]);
    expect(await db.select().from(redirects)).toEqual([]);
  });
});
