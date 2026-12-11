import { z } from "zod";

import { noteId, revisionId } from "@/db/ids";

export const TITLE_LIMIT = 200;
export const SUMMARY_LIMIT = 500;
export const LABEL_LIMIT = 60;
/** About thirty thousand words, several times the longest note there will be. */
export const BODY_LIMIT = 200_000;

// Postgres cannot store this character in text, and its error would quote the value it was given.
const NUL = "\u0000";

const text = (limit: number) => z.string().max(limit).refine((value) => !value.includes(NUL));
const oneLine = (limit: number) => text(limit).refine((value) => !/[\r\n]/.test(value));
const label = oneLine(LABEL_LIMIT)
  .nullable()
  .transform((value) => value?.trim() || null);

/** The version the editor last read or saved. A change made from an older one is refused. */
const baseVersion = z.number().int().positive();

/**
 * What the editor sends with a save. Parsed at the server action and nowhere
 * deeper. Strict, so a field the editor does not have (the address, the entry
 * number) is refused and never reaches the table.
 */
export const draftInput = z.strictObject({
  id: noteId,
  baseVersion,
  fields: z.strictObject({
    title: oneLine(TITLE_LIMIT),
    summary: oneLine(SUMMARY_LIMIT),
    topic: label,
    project: label,
    body: text(BODY_LIMIT),
  }),
});

/** What the preview sends: the text only. It is rendered and returned, never stored. */
export const previewInput = z.strictObject({ body: text(BODY_LIMIT) });

/** Which note's history to list. */
export const noteRef = z.strictObject({ id: noteId });

/** One kept copy, always named together with its note. */
export const revisionRef = z.strictObject({ id: noteId, revisionId });

export const restoreInput = z.strictObject({ id: noteId, revisionId, baseVersion });
