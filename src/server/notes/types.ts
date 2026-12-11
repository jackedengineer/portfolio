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

export type PublishableField = "title" | "summary" | "body";

export type PublishResult =
  | { ok: true; no: number }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "conflict"; currentVersion: number }
  | { ok: false; reason: "incomplete"; missing: PublishableField[] };
