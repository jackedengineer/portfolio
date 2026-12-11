import Link from "next/link";

import { noteNumber } from "@/lib/note-format";
import type { NoteState, NoteSummary } from "@/server/notes/types";

const STATE_LABEL: Record<NoteState, string> = {
  draft: "Draft",
  published: "Published",
  changed: "Unpublished changes",
};

const editedAt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

export function StateChip({ state }: { state: NoteState }) {
  return (
    <span className="chip" data-state={state}>
      {/* Alone in the editor's bar, "Draft" says nothing about what it describes. */}
      <span className="sr-only">State: </span>
      {STATE_LABEL[state]}
    </span>
  );
}

/** Every note, drafts included, most recently edited first. */
export function NoteList({ notes }: { notes: NoteSummary[] }) {
  if (notes.length === 0) {
    return <p className="t-lede">No notes yet. Start the first one with &ldquo;New note&rdquo;.</p>;
  }
  return (
    // The role is spelled out because a list without markers is not announced as a list by every screen reader.
    <ul role="list" className="flex flex-col border-t-[length:var(--rule-heavy)] border-ink">
      {notes.map((note) => (
        <li key={note.id}>
          <Link
            href={`/studio/notes/${note.id}`}
            className="logrow flex flex-wrap items-baseline gap-x-6 gap-y-1.5 border-b-[length:var(--rule-light)] border-ink px-3 py-4"
          >
            <span className="min-w-0 flex-[1_1_320px] text-[20px] leading-tight font-extrabold">
              {note.title.trim() === "" ? <span className="text-dim">Untitled</span> : note.title}
            </span>
            <StateChip state={note.state} />
            <span className="label label-lg flex-[0_0_72px]">{note.no === null ? "" : `No. ${noteNumber(note.no)}`}</span>
            <time className="label label-lg flex-[0_0_150px]" dateTime={note.updatedAt.toISOString()}>
              {editedAt.format(note.updatedAt)} UTC
            </time>
          </Link>
        </li>
      ))}
    </ul>
  );
}
