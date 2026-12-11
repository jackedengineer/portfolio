"use client";

import { useEffect, useState } from "react";

import { listRevisionsAction, revisionAction } from "@/app/studio/actions";
import type { NoteId, RevisionId } from "@/db/ids";
import type { RevisionReason } from "@/db/schema";
import type { RevisionSummary, ShownRevision } from "@/server/notes/types";

const WHY: Record<RevisionReason, string> = {
  publish: "Published",
  autosave: "Kept while writing",
  restore: "Kept before a restore",
};

const when = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const UNAVAILABLE = "The history could not be loaded. Close it and open it again in a moment.";

type Props = {
  noteId: NoteId;
  /** Restore a copy. Resolves to a sentence saying why it could not be done, or null when it was. */
  restore: (revisionId: RevisionId) => Promise<string | null>;
};

/**
 * The copies kept of a note: every publish, one every ten minutes of writing,
 * and the text each restore replaced. It is mounted when opened, so the list
 * is read fresh each time.
 */
export function History({ noteId, restore }: Props) {
  const [copies, setCopies] = useState<RevisionSummary[] | null>(null);
  const [shown, setShown] = useState<ShownRevision | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let wanted = true;
    void listRevisionsAction({ id: noteId })
      .catch(() => ({ status: "failed" as const }))
      .then((outcome) => {
        if (!wanted) return;
        if (outcome.status === "listed") setCopies(outcome.revisions);
        else setProblem(UNAVAILABLE);
      });
    return () => {
      wanted = false;
    };
  }, [noteId]);

  async function show(revisionId: RevisionId) {
    setProblem(null);
    const outcome = await revisionAction({ id: noteId, revisionId }).catch(() => ({ status: "failed" as const }));
    if (outcome.status === "found") setShown(outcome.revision);
    else setProblem(outcome.status === "not-found" ? "That copy is no longer there." : UNAVAILABLE);
  }

  async function restoreShown() {
    if (!shown || busy) return;
    setBusy(true);
    setProblem(await restore(shown.id));
    setBusy(false);
  }

  return (
    <section aria-label="History" className="flex flex-col gap-6">
      <p role="alert" className={problem === null ? undefined : "notice"}>
        {problem}
      </p>

      {copies === null && problem === null && <p className="hint">Loading the history…</p>}
      {copies?.length === 0 && (
        <p className="hint">
          Nothing has been kept yet. A copy is kept every ten minutes while you write, and each time you publish.
        </p>
      )}
      {copies !== null && copies.length > 0 && (
        <ol className="flex flex-col border-t-[length:var(--rule-heavy)] border-ink">
          {copies.map((copy) => (
            <li key={copy.id}>
              <button
                type="button"
                className="history-row"
                aria-current={shown?.id === copy.id ? "true" : undefined}
                onClick={() => void show(copy.id)}
              >
                <time dateTime={copy.at.toISOString()} className="font-bold">
                  {when.format(copy.at)}
                </time>
                <span className="label label-lg">{WHY[copy.reason]}</span>
                {copy.published && <span className="chip" data-state="published">Public now</span>}
              </button>
            </li>
          ))}
        </ol>
      )}

      {shown !== null && (
        <article className="sheet preview flex flex-col gap-6" aria-label={`The note as it was on ${when.format(shown.at)}`}>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="label label-lg">
              {when.format(shown.at)} · {WHY[shown.reason]}
            </p>
            <button type="button" className="btn btn-small" aria-disabled={busy} onClick={() => void restoreShown()}>
              {busy ? "Restoring…" : "Restore this version"}
            </button>
          </div>
          <p className="hint">Restoring replaces the text in the editor. That text is kept in this history first.</p>
          <p className="text-[clamp(28px,3vw,40px)] leading-none font-black tracking-[-0.02em] text-balance">
            {shown.title.trim() === "" ? <span className="text-dim">Untitled</span> : shown.title}
          </p>
          {shown.summary.trim() !== "" && <p className="text-[19px] leading-[1.4]">{shown.summary}</p>}
          <div className="note-body">{shown.content}</div>
        </article>
      )}
    </section>
  );
}
