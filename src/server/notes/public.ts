import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import { getDb } from "@/db/client";

import { renderMarkdown } from "@/lib/markdown";

import { getPublishedBySlug, listPublished } from "./notes";
import type { PublishedNote } from "./types";

/** Every cached public read carries this tag. Publishing refreshes it. */
export const NOTES_TAG = "notes";

/*
  What readers see is cached and tagged, so a page costs no query until a note
  is published, unpublished or moved. The one-day lifetime is a backstop for a
  change made straight in the database, which no tag refresh would announce.
  https://nextjs.org/docs/app/api-reference/directives/use-cache
  https://nextjs.org/docs/app/api-reference/functions/cacheTag
*/

export async function publishedNotes(): Promise<PublishedNote[]> {
  "use cache";
  cacheTag(NOTES_TAG);
  cacheLife("days");
  return listPublished(getDb());
}

export async function publishedNote(slug: string): Promise<PublishedNote | undefined> {
  "use cache";
  cacheTag(NOTES_TAG);
  cacheLife("days");
  return getPublishedBySlug(getDb(), slug);
}

/**
 * A published note with its Markdown already rendered. Rendering is cached
 * with the note, so the syntax highlighter runs once per publish, not per visit.
 */
export async function renderedNote(slug: string) {
  "use cache";
  cacheTag(NOTES_TAG);
  cacheLife("days");
  const note = await getPublishedBySlug(getDb(), slug);
  if (!note) return undefined;
  return { note, ...(await renderMarkdown(note.body)) };
}
