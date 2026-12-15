import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { NoteEditor } from "@/components/studio/note-editor";
import { StudioFrame } from "@/components/studio/studio-frame";
import { getDb } from "@/db/client";
import { noteId } from "@/db/ids";
import { requireOwner } from "@/server/auth/session";
import { getNote } from "@/server/notes/notes";
import { renderForStudio } from "@/server/notes/studio-render";
import { projects } from "@content/site";

export const metadata: Metadata = { title: "Edit note" };

// The note is read from the database on each visit, behind the session check.
export const dynamic = "force-dynamic";

export default async function EditNotePage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const id = noteId.safeParse((await params).id);
  const note = id.success ? await getNote(getDb(), id.data) : undefined;
  if (!note) notFound();

  return (
    <StudioFrame
      title="Edit note"
      hideTitle
      actions={
        <Link href="/studio" className="link">
          All notes
        </Link>
      }
    >
      <NoteEditor
        key={note.id}
        note={note}
        drawn={crypto.randomUUID()}
        projects={projects.map((project) => project.name)}
        // A text the renderer gives up on must not keep the editor from opening: it is here that the text gets fixed.
        preview={await renderForStudio(note.body)}
      />
    </StudioFrame>
  );
}
