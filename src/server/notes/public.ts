import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import { getDb } from "@/db/client";

import { renderMarkdown } from "@/lib/markdown";

import { getPublishedBySlug, listPublished, listRedirects } from "./notes";
import { NOTES_TAG } from "./tag";
import type { PublishedNote } from "./types";

/*
  What readers see is cached and tagged, so a page costs no query until a note
  is published, unpublished or moved. The lifetime is a backstop for whatever
  a tag refresh misses: a change made straight in the database, or a refresh
  cut short by the server stopping. Such a change shows within five minutes
  of the next visit, and nothing older than a day is ever served.
  https://nextjs.org/docs/app/api-reference/directives/use-cache
  https://nextjs.org/docs/app/api-reference/functions/cacheLife
*/
const LIFETIME = { stale: 300, revalidate: 300, expire: 86_400 };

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
 * Where an address that no longer has a note now leads, if a published note
 * used to live there. It looks in one cached list, as publishedNote() does.
 */
export async function movedTo(slug: string): Promise<string | undefined> {
  return (await redirects()).find((redirect) => redirect.from === slug)?.to;
}

async function redirects() {
  "use cache";
  cacheTag(NOTES_TAG);
  cacheLife(LIFETIME);
  return listRedirects(getDb());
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
