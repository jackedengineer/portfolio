import type { MetadataRoute } from "next";

import { publishedNotes } from "@/server/notes/public";
import { site } from "@content/site";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const notes = await publishedNotes();
  return [
    { url: `${site.url}/` },
    { url: `${site.url}/notes` },
    ...notes.map((note) => ({ url: `${site.url}/notes/${note.slug}`, lastModified: note.updatedAt })),
  ];
}
