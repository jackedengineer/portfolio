import { NoteList } from "@/components/studio/note-list";
import { SignOutButton } from "@/components/studio/passkey-forms";
import { RefreshOnReturn } from "@/components/studio/refresh-on-return";
import { StudioFrame } from "@/components/studio/studio-frame";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/session";
import { listNotes } from "@/server/notes/notes";

import { createNoteAction } from "../actions";

export default async function StudioPage() {
  await requireOwner();
  const notes = await listNotes(getDb());

  return (
    <StudioFrame
      title="Notes"
      actions={
        <>
          <form action={createNoteAction}>
            <button type="submit" className="btn btn-small">
              New note
            </button>
          </form>
          <SignOutButton />
        </>
      }
    >
      <RefreshOnReturn />
      <NoteList notes={notes} />
    </StudioFrame>
  );
}
