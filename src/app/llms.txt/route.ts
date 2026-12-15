import { addresses } from "@/lib/addresses";
import { publishedNotes } from "@/server/notes/public";
import { projects, site } from "@content/site";

/*
  Drawn for each request from the cached notes (src/server/notes/public.ts), so nothing here reads the
  database at build time and a publish shows on the next visit.
  https://nextjs.org/docs/app/guides/caching-without-cache-components#dynamic
*/
export const dynamic = "force-dynamic";

/* A plain index for language models: what the site is, and where each note's Markdown lives. Both addresses serve it. */
export async function GET() {
  const notes = await publishedNotes();
  const text = `# ${site.name}

> ${site.description}

## Work

${projects.map((p) => `- ${p.name}: ${p.what}`).join("\n")}

## Notes

${notes.map((n) => `- [${n.title}](${addresses.noteMarkdown(n.slug)}): ${n.summary}`).join("\n")}
`;
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
