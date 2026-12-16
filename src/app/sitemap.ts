import type { MetadataRoute } from "next";

import { publishedNotes } from "@/server/notes/public";
import { site } from "@content/site";

/*
  Drawn for each request from the cached notes (src/server/notes/public.ts), so nothing here reads the
  database at build time and a publish shows on the next visit.
  https://nextjs.org/docs/app/guides/caching-without-cache-components#dynamic
*/
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const notes = await publishedNotes();
  return [
    { url: `${site.url}/` },
    { url: `${site.url}/notes` },
    ...notes.map((note) => ({ url: `${site.url}/notes/${note.slug}`, lastModified: note.updatedAt })),
  ];
}
