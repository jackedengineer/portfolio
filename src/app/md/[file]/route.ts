import { noteAsMarkdown } from "@/lib/note-format";
import { publishedNote } from "@/server/notes/public";
import { site } from "@content/site";

/* The plain Markdown copy of a note, served at /notes/<slug>.md (see the rewrite in next.config.ts). */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const note = file.endsWith(".md") ? await publishedNote(file.slice(0, -3)) : undefined;
  if (!note) return new Response("Not found", { status: 404 });
  return new Response(noteAsMarkdown(note, `${site.url}/notes/${note.slug}`), {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
}
