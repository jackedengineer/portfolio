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
  is published, unpublished or moved. The lifetime is a backstop for a change
  made straight in the database, which no tag refresh would announce: such a
  change shows within the hour, and nothing older than a day is ever served.
  https://nextjs.org/docs/app/api-reference/directives/use-cache
  https://nextjs.org/docs/app/api-reference/functions/cacheLife
*/
const LIFETIME = { stale: 300, revalidate: 3600, expire: 86_400 };

export async function publishedNotes(): Promise<PublishedNote[]> {
  "use cache";
  cacheTag(NOTES_TAG);
  cacheLife(LIFETIME);
  return listPublished(getDb());
}

/**
 * The published note at an address. It looks in the one cached list, so an
 * address nobody published costs no query however many of them are tried.
 */
export async function publishedNote(slug: string): Promise<PublishedNote | undefined> {
  return (await publishedNotes()).find((note) => note.slug === slug);
}

/**
 * A published note with its Markdown already rendered. Rendering is cached
 * with the note, so the syntax highlighter runs once per publish, not per visit.
 * Call it only for an address publishedNote() found: each new argument is a
 * cache entry and a query.
 */
export async function renderedNote(slug: string) {
  "use cache";
  cacheTag(NOTES_TAG);
  cacheLife(LIFETIME);
  const note = await getPublishedBySlug(getDb(), slug);
  if (!note) return undefined;
  return { note, ...(await renderMarkdown(note.body)) };
}
