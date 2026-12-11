import { expect, test } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";

import { connect } from "@/db/connect";
import type { NoteId } from "@/db/ids";
import { notes } from "@/db/schema";
import { changeAddress, createNote, deleteNote, getNote, publishNote, saveDraft } from "@/server/notes/notes";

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

const text = (title: string, body: string) => ({ title, summary: "", topic: null, project: null, body });

test("of saves made at the same moment from one version, exactly one is stored", async () => {
  const note = await createNote(db, { title: "Racing saves" });
  created.push(note.id);

  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      saveDraft(db, { id: note.id, baseVersion: note.version, fields: text("Racing saves", `Writer ${i}.`) }),
    ),
  );

  const winners = results.flatMap((result, i) => (result.ok ? [i] : []));
  expect(winners).toHaveLength(1);
  expect(results.flatMap((result) => (result.ok ? [] : [result.reason]))).toEqual(Array(11).fill("conflict"));
  expect(await getNote(db, note.id)).toMatchObject({ version: note.version + 1, body: `Writer ${winners[0]}.` });
});

test("drafts given the same title at the same moment each get their own address", async () => {
  const drafts = await Promise.all(Array.from({ length: 8 }, (_, i) => createNote(db, { title: `Racing rename ${i}` })));
  created.push(...drafts.map((draft) => draft.id));

  const results = await Promise.all(
    drafts.map((draft) =>
      saveDraft(db, { id: draft.id, baseVersion: draft.version, fields: text("Racing to one title", "Text.") }),
    ),
  );

  expect(results.map((result) => result.ok)).toEqual(Array(8).fill(true));
  expect(new Set(results.map((result) => (result.ok ? result.slug : ""))).size).toBe(8);
});

test("a draft deleted and published at the same moment ends up one or the other, never both", async () => {
  for (let round = 0; round < 10; round += 1) {
    const note = await createNote(db, { title: `Racing delete ${round}` });
    await db.update(notes).set({ summary: "A summary.", body: "A body." }).where(eq(notes.id, note.id));

    const [deleted, published] = await Promise.all([
      deleteNote(db, { id: note.id, baseVersion: 1 }),
      publishNote(db, { id: note.id, baseVersion: 1 }),
    ]);

    const stored = await getNote(db, note.id);
    if (stored) created.push(note.id);
    expect([deleted.ok, published.ok].filter(Boolean), `round ${round}`).toHaveLength(1);
    if (published.ok) {
      expect(deleted).toEqual({ ok: false, reason: "published" });
      expect(stored).toMatchObject({ no: published.no });
    } else {
      expect(published).toEqual({ ok: false, reason: "not-found" });
      expect(stored).toBeUndefined();
    }
  }
});

test("of two notes asking for one address at the same moment, exactly one gets it", async () => {
  for (let round = 0; round < 8; round += 1) {
    const pair = await Promise.all(["a", "b"].map((side) => createNote(db, { title: `Racing address ${round} ${side}` })));
    created.push(...pair.map((note) => note.id));

    const results = await Promise.all(pair.map((note) => changeAddress(db, { id: note.id, slug: `racing-wanted-${round}` })));

    expect(results.map((result) => (result.ok ? "moved" : result.reason)).sort(), `round ${round}`).toEqual(["moved", "taken"]);
  }
});

test("a save and a change of address made at the same moment both go through", async () => {
  // Both take the note's row and the address lock. Taken in opposite orders they would deadlock, and one would fail.
  for (let round = 0; round < 12; round += 1) {
    const note = await createNote(db, { title: `Racing move ${round}` });
    created.push(note.id);

    const [saved, moved] = await Promise.all([
      saveDraft(db, { id: note.id, baseVersion: 1, fields: text(`Racing move renamed ${round}`, "Text.") }),
      changeAddress(db, { id: note.id, slug: `racing-moved-${round}` }),
    ]);

    expect([saved.ok, moved.ok], `round ${round}`).toEqual([true, true]);
    // Whichever came first, the chosen address is the one that stays.
    expect(await getNote(db, note.id)).toMatchObject({ slug: `racing-moved-${round}`, addressChosen: true });
  }
});
