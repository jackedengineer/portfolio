import "server-only";

import { unstable_cache } from "next/cache";

import { getDb } from "@/db/client";

import { pageOf } from "@/lib/markdown";
import type { Drawing } from "@/lib/markdown-shared";
import { draw } from "@/server/render/draw";

import { listPublished, listRedirects } from "./notes";
import { NOTES_TAG } from "./tag";
import type { PublishedNote } from "./types";

/*
  What readers see is cached and tagged, so a page costs no query until a note is published, unpublished or
  moved, which refreshes the tag (src/app/studio/actions.ts). The 300-second lifetime is a backstop for
  whatever a tag refresh misses, such as a change made straight in the database.

  This is the tagged data cache that works without Cache Components, which the Workers adapter does not
  fully support yet (ADR-003, ADR-008).
  https://nextjs.org/docs/app/guides/caching-without-cache-components#unstable_cache-for-non-fetch-functions
*/
const CACHED = { tags: [NOTES_TAG], revalidate: 300 };

/*
  The cache stores JSON and gives back the parsed copy, so a cached read keeps dates as text and the
  functions below turn them back into dates. Every caller sees the same shape, cached or not.
*/
type Stored = Omit<PublishedNote, "publishedAt" | "updatedAt"> & { publishedAt: string; updatedAt: string };

const store = (note: PublishedNote): Stored => ({
  ...note,
  publishedAt: note.publishedAt.toISOString(),
  updatedAt: note.updatedAt.toISOString(),
});

const revive = (note: Stored): PublishedNote => ({
  ...note,
  publishedAt: new Date(note.publishedAt),
  updatedAt: new Date(note.updatedAt),
});

const cachedNotes = unstable_cache(async () => (await listPublished(getDb())).map(store), ["public.notes"], CACHED);

const cachedRedirects = unstable_cache(async () => listRedirects(getDb()), ["public.redirects"], CACHED);

export async function publishedNotes(): Promise<PublishedNote[]> {
  return (await cachedNotes()).map(revive);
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
  return (await cachedRedirects()).find((redirect) => redirect.from === slug)?.to;
}

/**
 * A published note's drawing, cached with the rest. The arguments are part of the cache's key: the address,
 * and when the text readers see was published, so a new version is drawn anew. A drawing that fails throws,
 * and the cache keeps nothing: the next visit tries again.
 */
const cachedDrawing = unstable_cache(
  async (slug: string, published: string): Promise<Drawing | null> => {
    const note = await publishedNote(slug);
    if (!note || note.updatedAt.toISOString() !== published) return null;
    const outcome = await draw(note.body);
    if (outcome.status !== "drawn") throw new Error(`The published note could not be drawn: ${outcome.status}.`);
    return outcome.drawing;
  },
  ["public.drawing"],
  CACHED,
);

/** A published note with its Markdown drawn as the page's elements. */
export async function renderedNote(slug: string) {
  const note = await publishedNote(slug);
  if (!note) return undefined;
  const drawing = await cachedDrawing(slug, note.updatedAt.toISOString());
  if (!drawing) return undefined;
  return { note, ...pageOf(drawing) };
}
