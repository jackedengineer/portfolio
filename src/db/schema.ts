import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import type { NoteId, RevisionId } from "./ids";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/*
  A note row is the working copy: the text being edited. What readers see is
  the revision that published_revision_id points at, so a note is public
  exactly when that pointer is set. There is no status column to fall out of
  step with it. See docs/decisions/ADR-002-working-copy-and-revisions.md.
*/
export const notes = pgTable(
  "note",
  {
    id: uuid("id").$type<NoteId>().primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    /** True once the owner has picked the address. Until then, and until first publish, it follows the title. */
    slugChosen: boolean("slug_chosen").notNull().default(false),
    title: text("title").notNull().default(""),
    summary: text("summary").notNull().default(""),
    topic: text("topic"),
    project: text("project"),
    body: text("body").notNull().default(""),
    /** Raised by every save. A save that carries an older number is refused. */
    version: integer("version").notNull().default(1),
    /** The entry number, "No. 005". Given at first publish and kept for good. */
    no: integer("no").unique(),
    publishedRevisionId: uuid("published_revision_id").$type<RevisionId>(),
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
    /** A placeholder entry loaded by the seed command. */
    sample: boolean("sample").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Two columns, so the revision a note publishes must be one of its own.
    foreignKey({
      name: "note_publishes_own_revision",
      columns: [table.publishedRevisionId, table.id],
      foreignColumns: [revisions.id, revisions.noteId],
    }),
    check("note_slug_is_hyphenated_words", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check("note_no_is_positive", sql`${table.no} > 0`),
    check(
      "note_published_is_numbered_and_dated",
      sql`${table.publishedRevisionId} is null or (${table.no} is not null and ${table.firstPublishedAt} is not null)`,
    ),
  ],
);

export const REVISION_REASONS = ["publish", "autosave", "restore"] as const;
export type RevisionReason = (typeof REVISION_REASONS)[number];

/** A frozen copy of a note's text at one moment. Never edited after it is written. */
export const revisions = pgTable(
  "revision",
  {
    id: uuid("id").$type<RevisionId>().primaryKey().defaultRandom(),
    // The return type is spelled out because note and revision refer to each other.
    noteId: uuid("note_id")
      .$type<NoteId>()
      .notNull()
      .references((): AnyPgColumn => notes.id, { onDelete: "cascade" }),
    // Text with a check, not an enum: a Postgres enum cannot lose a value once it has one.
    reason: text("reason").$type<RevisionReason>().notNull(),
    /** The note's version when this copy was taken. */
    noteVersion: integer("note_version").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    topic: text("topic"),
    project: text("project"),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("revision_note_created_idx").on(table.noteId, table.createdAt),
    unique("revision_id_note_unique").on(table.id, table.noteId),
    check("revision_reason_is_known", sql`${table.reason} in ('publish', 'autosave', 'restore')`),
  ],
);

/** An address a note used to have. Requests for it are sent to the note's current address. */
export const redirects = pgTable(
  "redirect",
  {
    fromSlug: text("from_slug").primaryKey(),
    noteId: uuid("note_id")
      .$type<NoteId>()
      .notNull()
      .references(() => notes.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [check("redirect_slug_is_hyphenated_words", sql`${table.fromSlug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`)],
);

export * from "./auth-schema";
