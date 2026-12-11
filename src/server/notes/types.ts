import type { ReactElement } from "react";

import type { NoteId, RevisionId } from "@/db/ids";
import type { RevisionReason } from "@/db/schema";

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
 * and its text differs from the text readers see.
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

/** The fields a save carries. The address is not one of them: saveDraft decides it. */
export type DraftFields = {
  title: string;
  summary: string;
  topic: string | null;
  project: string | null;
  body: string;
};

export type SaveResult =
  | { ok: true; version: number; savedAt: Date; slug: string; state: NoteState }
  | { ok: false; reason: "conflict"; currentVersion: number }
  | { ok: false; reason: "not-found" };

/**
 * What a save tells the editor. "signed-out" is an answer and not a redirect,
 * because a redirect would throw away the text on screen.
 */
export type SaveOutcome =
  | { status: "saved"; version: number; savedAt: Date; slug: string; state: NoteState }
  | { status: "conflict" | "not-found" | "invalid" | "signed-out" | "failed" };

/** One line of a note's history: a copy that was kept, when, and why. */
export type RevisionSummary = {
  id: RevisionId;
  reason: RevisionReason;
  at: Date;
  title: string;
  /** True for the copy readers are served now. */
  published: boolean;
};

/** A kept copy with its text. */
export type Revision = Omit<RevisionSummary, "published"> & Omit<DraftFields, "title">;

/** A restore answers as a save does: it is one, of older text. */
export type RestoreResult = SaveResult;

type Refused = "invalid" | "signed-out" | "failed";

export type RevisionListOutcome = { status: "listed"; revisions: RevisionSummary[] } | { status: Refused };

/**
 * A kept copy as the history shows it: its facts, and its text rendered as the
 * public page renders it. The rendering is null for a text too heavy to draw.
 * The copy is still an answer then, because it can still be restored.
 */
export type ShownRevision = Omit<RevisionSummary, "published"> & { summary: string; content: ReactElement | null };

export type RevisionOutcome = { status: "found"; revision: ShownRevision } | { status: "not-found" | Refused };

export type RestoreOutcome = { status: "restored" | "conflict" | "not-found" | Refused };

/** "published" is any note with an entry number: one that readers see, or have seen. */
export type DeleteResult =
  | { ok: true }
  | { ok: false; reason: "published" | "not-found" }
  | { ok: false; reason: "conflict"; currentVersion: number };

export type DeleteOutcome = { status: "deleted" | "published" | "conflict" | "not-found" | Refused };

/**
 * Text rendered for the studio as the public page renders it, or why it was
 * not. "too-heavy" is text the renderer gave up on: it would take longer than
 * the site allows, or it is nested deeper than a page can be.
 */
export type StudioRender = { status: "rendered"; content: ReactElement } | { status: "too-heavy" | "failed" };

/** What the preview gets back. */
export type PreviewOutcome = StudioRender | { status: "invalid" | "signed-out" };

export type PublishableField = "title" | "summary" | "body";

export type PublishResult =
  | { ok: true; no: number }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "conflict"; currentVersion: number }
  | { ok: false; reason: "incomplete"; missing: PublishableField[] };
