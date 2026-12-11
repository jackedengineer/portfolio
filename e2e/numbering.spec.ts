import { expect, test } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";

import { connect } from "@/db/connect";
import type { NoteId } from "@/db/ids";
import { notes } from "@/db/schema";
import { createNote, publishNote } from "@/server/notes/notes";

/*
  These need real connections racing each other, which the in-memory test
  database cannot do: it has one connection, so "at once" runs in turn there.
  No browser is involved; they live here because this suite has a real Postgres.
*/

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);
const created: NoteId[] = [];

test.afterAll(async () => {
  if (created.length > 0) await db.delete(notes).where(inArray(notes.id, created));
  await pool.end();
});

test("notes published at the same moment each get their own entry number", async () => {
  const ids = await Promise.all(
    Array.from({ length: 12 }, async (_, i) => {
      const note = await createNote(db, { title: `Racing publish ${i}` });
      created.push(note.id);
      await db.update(notes).set({ summary: "A summary.", body: "A body." }).where(eq(notes.id, note.id));
      return note.id;
    }),
  );

  const results = await Promise.all(ids.map((id) => publishNote(db, { id, baseVersion: 1 })));

  const numbers = results.map((result) => (result.ok ? result.no : result.reason));
  const lowest = Math.min(...numbers.filter((n) => typeof n === "number"));
  expect([...numbers].sort((a, b) => Number(a) - Number(b))).toEqual(Array.from({ length: 12 }, (_, i) => lowest + i));
});

test("notes started at the same moment with the same title each get their own address", async () => {
  const started = await Promise.all(Array.from({ length: 8 }, () => createNote(db, { title: "Racing title" })));
  created.push(...started.map((note) => note.id));
  expect(new Set(started.map((note) => note.slug)).size).toBe(8);
});
