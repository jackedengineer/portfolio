import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { StudioFrame } from "@/components/studio/studio-frame";
import { getDb } from "@/db/client";
import { noteId } from "@/db/ids";
import { requireOwner } from "@/server/auth/session";
import { getNote } from "@/server/notes/notes";

export const metadata: Metadata = { title: "Edit note" };

// The note is read from the database on each visit, behind the session check.
export const instant = false;

export default async function EditNotePage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const id = noteId.safeParse((await params).id);
  const note = id.success ? await getNote(getDb(), id.data) : undefined;
  if (!note) notFound();

  return (
    <StudioFrame
      title={note.title.trim() === "" ? "Untitled" : note.title}
      actions={
        <Link href="/studio" className="link">
          All notes
        </Link>
      }
    >
      <p className="t-lede">The editor arrives in the next change.</p>
    </StudioFrame>
  );
}
