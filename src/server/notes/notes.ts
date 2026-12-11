import { and, desc, eq, like, ne, or, sql } from "drizzle-orm";

import type { Database } from "@/db/database";
import type { NoteId } from "@/db/ids";
import { notes, redirects, revisions } from "@/db/schema";

import { slugify } from "./slug";
import type {
  DraftFields,
  EditableNote,
  NoteState,
  NoteSummary,
  PublishableField,
  PublishedNote,
  PublishResult,
  SaveResult,
} from "./types";

const WORDS_PER_MINUTE = 220;
const PUBLISHABLE: PublishableField[] = ["title", "summary", "body"];
const DRAFT_FIELDS = ["title", "summary", "topic", "project", "body"] as const satisfies ReadonlyArray<keyof DraftFields>;
/** While a note is being edited, a copy of it is kept at most this often. */
const COPY_EVERY_MS = 10 * 60 * 1000;

/**
 * The first of base, base-2, base-3… that no note uses and no redirect points
 * from. A note asking on its own behalf does not count as using its address.
 */
async function freeSlug(db: Database, base: string, asking?: NoteId): Promise<string> {
  const matches = or(eq(notes.slug, base), like(notes.slug, `${base}-%`));
  const taken = new Set(
    [
      ...(await db
        .select({ slug: notes.slug })
        .from(notes)
        .where(asking ? and(matches, ne(notes.id, asking)) : matches)),
      ...(await db
        .select({ slug: redirects.fromSlug })
        .from(redirects)
        .where(or(eq(redirects.fromSlug, base), like(redirects.fromSlug, `${base}-%`)))),
    ].map((row) => row.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }
}

/** Start a draft. Its address comes from the title and can be changed until it is published. */
export async function createNote(
  db: Database,
  input: { title?: string },
): Promise<{ id: NoteId; slug: string; version: number }> {
  const title = input.title?.trim() ?? "";
  const base = slugify(title) || "untitled";
  return db.transaction(async (tx) => {
    // Picking a free address reads then writes, so two notes started at once must take turns.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('note.slug'))`);
    const [note] = await tx
      .insert(notes)
      .values({ slug: await freeSlug(tx, base), title })
      .returning({ id: notes.id, slug: notes.slug, version: notes.version });
    return note;
  });
}

/**
 * Whether a note's working copy differs from the revision readers are served,
 * or null for a note that is not public. For queries that left-join the
 * published revision. The text is compared, not the version, so text that
 * was changed and then changed back does not count as a change.
 */
const differsFromPublished = sql<boolean | null>`case when ${revisions.id} is null then null else
  (${notes.title}, ${notes.summary}, ${notes.topic}, ${notes.project}, ${notes.body})
  is distinct from
  (${revisions.title}, ${revisions.summary}, ${revisions.topic}, ${revisions.project}, ${revisions.body})
end`;

function noteState(differs: boolean | null): NoteState {
  if (differs === null) return "draft";
  return differs ? "changed" : "published";
}

/** Where a note stands against the text readers see. For use inside the transaction that changed it. */
async function stateOf(db: Database, id: NoteId): Promise<NoteState> {
  const [{ differs }] = await db
    .select({ differs: differsFromPublished })
    .from(notes)
    .leftJoin(revisions, eq(notes.publishedRevisionId, revisions.id))
    .where(eq(notes.id, id));
  return noteState(differs);
}

/**
 * Keep a copy of the text just saved, unless a copy of any kind was kept in
 * the last ten minutes, or the newest copy already holds this very text.
 */
async function keepCopyIfDue(
  db: Database,
  saved: { id: NoteId; version: number; fields: DraftFields; now: Date },
): Promise<void> {
  const [newest] = await db
    .select()
    .from(revisions)
    .where(eq(revisions.noteId, saved.id))
    .orderBy(desc(revisions.createdAt))
    .limit(1);
  if (newest) {
    if (saved.now.getTime() - newest.createdAt.getTime() <= COPY_EVERY_MS) return;
    if (DRAFT_FIELDS.every((field) => newest[field] === saved.fields[field])) return;
  }
  await db.insert(revisions).values({
    noteId: saved.id,
    reason: "autosave",
    noteVersion: saved.version,
    ...saved.fields,
    createdAt: saved.now,
  });
}

/**
 * Store the editor's text, unless the note has moved on since the editor read
 * it. Until a note is first published its address follows its title. After
 * that the address is public, and only changing it on purpose moves it.
 */
export async function saveDraft(
  db: Database,
  input: { id: NoteId; baseVersion: number; fields: DraftFields; now?: Date },
): Promise<SaveResult> {
  return db.transaction(async (tx): Promise<SaveResult> => {
    // Locked, so of two saves made from the same version the second waits and then sees the first.
    const [note] = await tx.select().from(notes).where(eq(notes.id, input.id)).for("update");
    if (!note) return { ok: false, reason: "not-found" };
    if (note.version !== input.baseVersion) {
      return { ok: false, reason: "conflict", currentVersion: note.version };
    }
    // Typed and deleted again, say. Nothing is written, so the note keeps its place in the list and its history.
    if (DRAFT_FIELDS.every((field) => note[field] === input.fields[field])) {
      return {
        ok: true,
        version: note.version,
        savedAt: note.updatedAt,
        slug: note.slug,
        state: await stateOf(tx, input.id),
      };
    }

    let slug = note.slug;
    const base = slugify(input.fields.title) || "untitled";
    if (note.no === null && slug !== base) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('note.slug'))`);
      slug = await freeSlug(tx, base, input.id);
    }

    const now = input.now ?? new Date();
    const version = note.version + 1;
    await tx
      .update(notes)
      .set({ ...input.fields, slug, version, updatedAt: now })
      .where(eq(notes.id, input.id));
    await keepCopyIfDue(tx, { id: input.id, version, fields: input.fields, now });
    return { ok: true, version, savedAt: now, slug, state: await stateOf(tx, input.id) };
  });
}

/**
 * Make a note's current text public. The text is frozen as a revision and the
 * note is pointed at it. A note keeps the entry number it got the first time.
 */
export async function publishNote(
  db: Database,
  input: { id: NoteId; baseVersion: number; now?: Date },
): Promise<PublishResult> {
  return db.transaction(async (tx): Promise<PublishResult> => {
    // Numbering reads the highest number and adds one, so two publishes must not do it at the same time.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('note.no'))`);

    const [note] = await tx.select().from(notes).where(eq(notes.id, input.id)).for("update");
    if (!note) return { ok: false, reason: "not-found" };
    if (note.version !== input.baseVersion) {
      return { ok: false, reason: "conflict", currentVersion: note.version };
    }
    const missing = PUBLISHABLE.filter((field) => note[field].trim() === "");
    if (missing.length > 0) return { ok: false, reason: "incomplete", missing };
    // One clock for the whole publish, so a first publish is not "modified" before it was "published".
    const now = input.now ?? new Date();

    const [revision] = await tx
      .insert(revisions)
      .values({
        noteId: note.id,
        reason: "publish",
        noteVersion: note.version,
        title: note.title,
        summary: note.summary,
        topic: note.topic,
        project: note.project,
        body: note.body,
        createdAt: now,
      })
      .returning({ id: revisions.id });

    let no = note.no;
    if (no === null) {
      const [highest] = await tx.select({ next: sql<number>`coalesce(max(${notes.no}), 0) + 1` }).from(notes);
      no = Number(highest.next);
    }

    await tx
      .update(notes)
      .set({
        publishedRevisionId: revision.id,
        no,
        firstPublishedAt: note.firstPublishedAt ?? now,
      })
      .where(eq(notes.id, note.id));
    return { ok: true, no };
  });
}

/**
 * Published notes joined to the revision readers are served. A draft has no
 * such revision, so it never appears. The join also insists that the revision
 * belongs to the note and was written by a publish, so a pointer set wrongly
 * by later code cannot put unpublished text in front of a reader.
 */
function publishedRows(db: Database) {
  return db
    .select({
      slug: notes.slug,
      no: notes.no,
      sample: notes.sample,
      publishedAt: notes.firstPublishedAt,
      title: revisions.title,
      summary: revisions.summary,
      topic: revisions.topic,
      project: revisions.project,
      body: revisions.body,
      updatedAt: revisions.createdAt,
    })
    .from(notes)
    .innerJoin(
      revisions,
      and(eq(notes.publishedRevisionId, revisions.id), eq(revisions.noteId, notes.id), eq(revisions.reason, "publish")),
    );
}

type PublishedRow = Awaited<ReturnType<typeof publishedRows>>[number];

function toPublishedNote(row: PublishedRow): PublishedNote {
  const { no, publishedAt } = row;
  if (no === null || publishedAt === null) {
    // The check constraint note_published_is_numbered_and_dated rules this out.
    throw new Error(`The published note "${row.slug}" has no entry number or date`);
  }
  const words = row.body.split(/\s+/).filter(Boolean).length;
  return { ...row, no, publishedAt, minutes: Math.max(1, Math.round(words / WORDS_PER_MINUTE)) };
}

/** Every published note, newest entry number first. */
export async function listPublished(db: Database): Promise<PublishedNote[]> {
  return (await publishedRows(db).orderBy(desc(notes.no))).map(toPublishedNote);
}

/** The published note at an address, or undefined if there is none or it is a draft. */
export async function getPublishedBySlug(db: Database, slug: string): Promise<PublishedNote | undefined> {
  const [row] = await publishedRows(db).where(eq(notes.slug, slug));
  return row ? toPublishedNote(row) : undefined;
}

/** Every note, for the studio: drafts included, most recently edited first. */
export async function listNotes(db: Database): Promise<NoteSummary[]> {
  const rows = await db
    .select({
      id: notes.id,
      slug: notes.slug,
      title: notes.title,
      no: notes.no,
      updatedAt: notes.updatedAt,
      differs: differsFromPublished,
    })
    .from(notes)
    .leftJoin(revisions, eq(notes.publishedRevisionId, revisions.id))
    .orderBy(desc(notes.updatedAt));
  return rows.map(({ differs, ...row }) => ({ ...row, state: noteState(differs) }));
}

/** The working copy of one note, for the editor. */
export async function getNote(db: Database, id: NoteId): Promise<EditableNote | undefined> {
  const [row] = await db
    .select({
      id: notes.id,
      slug: notes.slug,
      title: notes.title,
      summary: notes.summary,
      topic: notes.topic,
      project: notes.project,
      body: notes.body,
      version: notes.version,
      no: notes.no,
      updatedAt: notes.updatedAt,
      differs: differsFromPublished,
    })
    .from(notes)
    .leftJoin(revisions, eq(notes.publishedRevisionId, revisions.id))
    .where(eq(notes.id, id));
  if (!row) return undefined;
  const { differs, ...note } = row;
  return { ...note, state: noteState(differs) };
}
