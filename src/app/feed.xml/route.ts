import { addresses } from "@/lib/addresses";
import { publishedNotes } from "@/server/notes/public";
import { site } from "@content/site";

/*
  Drawn for each request from the cached notes (src/server/notes/public.ts), so nothing here reads the
  database at build time and a publish shows on the next visit.
  https://nextjs.org/docs/app/guides/caching-without-cache-components#dynamic
*/
export const dynamic = "force-dynamic";

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c] ?? c);
}

export async function GET() {
  const notes = await publishedNotes();
  const updated = notes.reduce((latest, n) => (n.updatedAt > latest ? n.updatedAt : latest), new Date(0));
  const entries = notes
    .map((note) => {
      const url = addresses.note(note.slug);
      return `  <entry>
    <title>${escapeXml(note.title)}</title>
    <link href="${escapeXml(url)}"/>
    <id>${escapeXml(url)}</id>
    <updated>${note.updatedAt.toISOString()}</updated>
    <published>${note.publishedAt.toISOString()}</published>
    <summary>${escapeXml(note.summary)}</summary>
  </entry>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(site.name)}</title>
  <subtitle>${escapeXml(site.description)}</subtitle>
  <link href="${escapeXml(addresses.feed)}" rel="self"/>
  <link href="${escapeXml(addresses.notes)}"/>
  <id>${escapeXml(addresses.notes)}</id>
  <updated>${updated.toISOString()}</updated>
  <author><name>${escapeXml(site.name)}</name></author>
${entries}
</feed>
`;
  return new Response(xml, { headers: { "Content-Type": "application/atom+xml; charset=utf-8" } });
}
