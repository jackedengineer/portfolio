import type { NoteId } from "@/db/ids";

/** What a reader gets: a note's text as it was last published, and its public facts. */
export type PublishedNote = {
  slug: string;
  no: number;
  title: string;
  summary: string;
  topic: string | null;
  project: string | null;
  body: string;
  /** When the note first went public. This is the date shown beside it. */
  publishedAt: Date;
  /** When the text readers see was published. */
  updatedAt: Date;
  sample: boolean;
  /** Reading time in whole minutes, at least 1. */
  minutes: number;
};

/**
 * Where a note stands, as the studio shows it. "changed" means it is public
 * and has edits that readers do not see yet.
 */
export type NoteState = "draft" | "published" | "changed";

/** One line of the studio's list of notes. */
export type NoteSummary = {
  id: NoteId;
  slug: string;
  title: string;
  /** The entry number, kept even while the note is not public. */
  no: number | null;
  state: NoteState;
  updatedAt: Date;
};

/** A note as the editor holds it: the working copy, whether or not any of it is public. */
export type EditableNote = {
  id: NoteId;
  slug: string;
  title: string;
  summary: string;
  topic: string | null;
  project: string | null;
  body: string;
  /** Sent back with every save. A save that carries an older number is refused. */
  version: number;
  no: number | null;
  state: NoteState;
  updatedAt: Date;
};

export type PublishableField = "title" | "summary" | "body";

export type PublishResult =
  | { ok: true; no: number }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "conflict"; currentVersion: number }
  | { ok: false; reason: "incomplete"; missing: PublishableField[] };
