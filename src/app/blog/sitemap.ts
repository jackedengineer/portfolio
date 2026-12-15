import type { MetadataRoute } from "next";

import { addresses } from "@/lib/addresses";
import { publishedNotes } from "@/server/notes/public";

/*
  The blog's sitemap, served at blog.jacked.dev/sitemap.xml by a rewrite in next.config.ts: the notes list
  and every published note. Drawn for each request from the cached notes (src/server/notes/public.ts), so
  nothing here reads the database at build time and a publish shows on the next visit.
*/
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const notes = await publishedNotes();
  return [
    { url: addresses.notes },
    ...notes.map((note) => ({ url: addresses.note(note.slug), lastModified: note.updatedAt })),
  ];
}
