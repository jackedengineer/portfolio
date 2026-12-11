"use client";

import { type Ref, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { listRevisionsAction, revisionAction } from "@/app/studio/actions";
import type { NoteId, RevisionId } from "@/db/ids";
import type { RevisionReason } from "@/db/schema";
import { HISTORY_LIMIT } from "@/server/notes/limits";
import type { RevisionListOutcome, RevisionOutcome, RevisionSummary, ShownRevision } from "@/server/notes/types";

import { openBeside } from "./open-beside";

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

const NO_LIST: Record<Exclude<RevisionListOutcome["status"], "listed">, string> = {
  "signed-out":
    "You have been signed out, so the history cannot be shown. Sign in from another tab, then choose Try again.",
  invalid: "The history could not be loaded. Try again in a moment.",
  failed: "The history could not be loaded. Try again in a moment.",
};

const NO_COPY: Record<Exclude<RevisionOutcome["status"], "found">, string> = {
  "not-found": "That copy is no longer there.",
  "signed-out": "You have been signed out, so the copy cannot be shown. Sign in from another tab, then choose it again.",
  invalid: "That copy could not be opened. Choose it again in a moment.",
  failed: "That copy could not be opened. Choose it again in a moment.",
};

type Props = {
  noteId: NoteId;
  /** A number that goes up when the note is published or unpublished: the list is then out of date, and is read again. */
  changes: number;
  /**
   * Restore a copy. The label is the copy's date, for telling the owner afterwards which one it was.
   * Resolves to a sentence saying why it could not be done, or null when it was.
   */
  restore: (revisionId: RevisionId, label: string) => Promise<string | null>;
  ref?: Ref<HTMLElement>;
};

/**
 * The copies kept of a note: every publish, one every ten minutes of writing,
 * and the text each restore replaced. It is mounted when opened, so the list
 * is read fresh each time, and read again when a publish or an unpublish
 * changes which copy is public.
 */
export function History({ noteId, changes, restore, ref }: Props) {
  const [copies, setCopies] = useState<RevisionSummary[] | null>(null);
  const [shown, setShown] = useState<ShownRevision | null>(null);
  /** What stopped the list, or one copy, from being shown. A list that did not load can be asked for again. */
  const [problem, setProblem] = useState<{ message: string; retry: boolean } | null>(null);
  const [restoreProblem, setRestoreProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const copy = useRef<HTMLElement>(null);

  useEffect(() => {
    let wanted = true;
    void listRevisionsAction({ id: noteId })
      .catch((): RevisionListOutcome => ({ status: "failed" }))
      .then((outcome) => {
        if (!wanted) return;
        if (outcome.status === "listed") setCopies(outcome.revisions);
        else setProblem({ message: NO_LIST[outcome.status], retry: true });
      });
    return () => {
      wanted = false;
    };
  }, [noteId, attempt, changes]);

  function tryAgain() {
    setProblem(null);
    setAttempt((n) => n + 1);
  }

  async function show(revisionId: RevisionId) {
    setProblem(null);
    const outcome = await revisionAction({ id: noteId, revisionId }).catch((): RevisionOutcome => ({ status: "failed" }));
    if (outcome.status !== "found") return setProblem({ message: NO_COPY[outcome.status], retry: false });
    // Drawn before the focus moves to it. The copy is then read out by its name and scrolled into
    // view, and "Restore this copy" is the next Tab. Without this, choosing a row seems to do nothing.
    flushSync(() => {
      setShown(outcome.revision);
      setRestoreProblem(null);
    });
    copy.current?.focus();
  }

  async function restoreShown() {
    if (!shown || busy) return;
    setBusy(true);
    setRestoreProblem(await restore(shown.id, when.format(shown.at)));
    setBusy(false);
  }

  return (
    <section ref={ref} tabIndex={-1} aria-label="History" className="flex flex-col gap-6">
      <div className={problem === null ? undefined : "notice"}>
        <p role="alert">{problem?.message}</p>
        {problem?.retry && (
          <button type="button" className="btn btn-small self-start" onClick={tryAgain}>
            Try again
          </button>
        )}
      </div>

      {copies === null && problem === null && <p className="hint">Loading the history…</p>}
      {copies?.length === 0 && (
        <p className="hint">
          Nothing has been kept yet. While you write, the text is kept as it stood about every ten minutes, and each time
          you publish.
        </p>
      )}
      {copies !== null && copies.length > 0 && (
        // The role is spelled out because a list without markers is not announced as a list by every screen reader.
        <ol role="list" className="flex flex-col border-t-[length:var(--rule-heavy)] border-ink">
          {copies.map((kept) => (
            <li key={kept.id}>
              <button
                type="button"
                className="history-row"
                aria-current={shown?.id === kept.id ? "true" : undefined}
                onClick={() => void show(kept.id)}
              >
                <time dateTime={kept.at.toISOString()} className="font-bold">
                  {when.format(kept.at)}
                </time>
                <span className="label label-lg">{WHY[kept.reason]}</span>
                {kept.published && <span className="chip" data-state="published">Public now</span>}
              </button>
            </li>
          ))}
        </ol>
      )}
      {copies?.length === HISTORY_LIMIT && (
        <p className="hint">These are the {HISTORY_LIMIT} newest copies. Older ones are still kept, but are not listed.</p>
      )}

      {shown !== null && (
        <article
          ref={copy}
          tabIndex={-1}
          className="sheet preview flex flex-col gap-6"
          aria-label={`The note as it was on ${when.format(shown.at)}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="label label-lg">
              {when.format(shown.at)} · {WHY[shown.reason]}
            </p>
            <button type="button" className="btn btn-small" aria-disabled={busy} onClick={() => void restoreShown()}>
              {busy ? "Restoring…" : "Restore this copy"}
            </button>
          </div>
          {/* Beside the button it answers, not at the top of the panel. */}
          <p role="alert" className={restoreProblem === null ? undefined : "notice"}>
            {restoreProblem}
          </p>
          <p className="hint">Restoring replaces the text in the editor. That text is kept in this history first.</p>
          <h2 className="text-[clamp(28px,3vw,40px)] leading-none font-black tracking-[-0.02em] text-balance">
            {shown.title.trim() === "" ? <span className="text-dim">Untitled</span> : shown.title}
          </h2>
          {shown.summary.trim() !== "" && <p className="text-[19px] leading-[1.4]">{shown.summary}</p>}
          {shown.content === null ? (
            <p className="notice-error">
              The site gave up on drawing this copy: its text takes too long, or it is nested too deep. It can still be
              restored.
            </p>
          ) : (
            // A link followed here would replace the editor.
            <div className="note-body" onClickCapture={openBeside}>
              {shown.content}
            </div>
          )}
        </article>
      )}
    </section>
  );
}
