import { addresses } from "@/lib/addresses";
import { noteAsMarkdown } from "@/lib/note-format";
import { movedTo, publishedNote } from "@/server/notes/public";

/*
  Drawn for each request from the cached notes (src/server/notes/public.ts), so nothing here reads the
  database at build time and a publish shows on the next visit.
  https://nextjs.org/docs/app/guides/caching-without-cache-components#dynamic
*/
export const dynamic = "force-dynamic";

/* The plain Markdown copy of a note, served at <blog>/<slug>.md (see the rewrite in next.config.ts). */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const slug = file.endsWith(".md") ? file.slice(0, -3) : undefined;
  const note = slug === undefined ? undefined : await publishedNote(slug);
  if (!note) {
    // The Markdown copy of a note that was moved follows it, as the page does.
    const moved = slug === undefined ? undefined : await movedTo(slug);
    if (moved) return new Response(null, { status: 308, headers: { Location: addresses.noteMarkdown(moved) } });
    return new Response("Not found", { status: 404 });
  }
  return new Response(noteAsMarkdown(note, addresses.note(note.slug)), {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
}
