import type { Root } from "hast";

/*
  What both halves of the renderer agree on. Kept apart from both, so the
  site can know the limits and the shape of a drawing without carrying the
  Markdown libraries, which only the drawing Worker loads (ADR-005).
*/

/** How long one text may take to draw, in milliseconds. A long note takes a tenth of this. */
export const RENDER_BUDGET_MS = 4_000;

/** How many elements deep a drawn note may go. Real writing stays under twenty. */
export const MAX_DEPTH = 100;

export type TocEntry = { id: string; text: string };

/** A note drawn as an HTML tree, with the list of its sections. Plain data: it crosses to the site and is cached. */
export type Drawing = { tree: Root; toc: TocEntry[] };

/** What drawing a text comes to, wherever it runs. A text nested too deep is an answer, not an error. */
export type TreeAnswer = { status: "drawn"; drawing: Drawing } | { status: "too-deep" };
