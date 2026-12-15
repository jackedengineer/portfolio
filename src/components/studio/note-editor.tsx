"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type KeyboardEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";

import {
  changeAddressAction,
  deleteNoteAction,
  publishAction,
  restoreRevisionAction,
  unpublishAction,
} from "@/app/studio/actions";
import type { NoteId, RevisionId } from "@/db/ids";
import { addresses } from "@/lib/addresses";
import { noteNumber } from "@/lib/note-format";
import { BODY_LIMIT, LABEL_LIMIT, SUMMARY_LIMIT, TITLE_LIMIT } from "@/server/notes/limits";
import type {
  AddressOutcome,
  DeleteOutcome,
  DraftFields,
  EditableNote,
  PublishableField,
  PublishOutcome,
  RestoreOutcome,
  StudioRender,
  UnpublishOutcome,
} from "@/server/notes/types";

import { History } from "./history";
import { StateChip } from "./note-list";
import { Preview } from "./preview";
import { PublishBar } from "./publish-bar";
import { SaveProblem, SaveStatus } from "./save-status";
import { useNoteDesk } from "./use-note-desk";

// Its own file of script, fetched when an editor page opens. No public page asks for it.
const MarkdownEditor = lazy(() => import("./markdown-editor").then((module) => ({ default: module.MarkdownEditor })));

const LABELS = { write: "Write", preview: "Preview", history: "History" };
const LEAVE_QUESTION = "This note has text that is not saved. Leave without saving it?";
const NOT_RESTORED: Record<Exclude<RestoreOutcome["status"], "restored">, string> = {
  conflict: "This note was changed somewhere else, so nothing was restored. Reload the page to see its newest text.",
  "not-found": "That copy is no longer there, so nothing was restored.",
  "signed-out": "You have been signed out, so nothing was restored. Sign in from another tab, then try again.",
  invalid: "The site could not restore that copy. Reload the page and try again.",
  failed: "The site could not restore that copy. Try again in a moment.",
};
const NOT_DELETED: Record<Exclude<DeleteOutcome["status"], "deleted" | "not-found">, string> = {
  published: "This note has been published, so it cannot be deleted. Reload the page to see it as it is now.",
  conflict: "This note was changed somewhere else, so it was not deleted. Reload the page to see its newest text.",
  "signed-out": "You have been signed out, so nothing was deleted. Sign in from another tab, then try again.",
  invalid: "The site could not delete this note. Reload the page and try again.",
  failed: "The site could not delete this note. Try again in a moment.",
};

const NOT_SAVED_FIRST = "Wait until the top of the page says Saved, then try again.";
const NOT_PUBLISHED: Record<Exclude<PublishOutcome["status"], "published" | "incomplete">, string> = {
  "too-heavy":
    "Nothing was published. The site gave up on drawing this text: it takes too long, or it is nested too deep. The preview shows the same problem.",
  conflict: "The stored note is newer than this page, so nothing was published. Reload the page to see its newest text.",
  "not-found": "This note is no longer there, so nothing was published.",
  "signed-out": "You have been signed out, so nothing was published. Sign in from another tab, then try again.",
  invalid: "The site could not publish this note. Reload the page and try again.",
  failed: "The site could not publish this note. Try again in a moment.",
};
const NOT_UNPUBLISHED: Record<Exclude<UnpublishOutcome["status"], "unpublished">, string> = {
  "not-found": "This note is no longer there.",
  "signed-out": "You have been signed out, so the note is still public. Sign in from another tab, then try again.",
  invalid: "The site could not unpublish this note. Reload the page and try again.",
  failed: "The site could not unpublish this note, so it is still public. Try again in a moment.",
};
const NOT_MOVED: Record<Exclude<AddressOutcome["status"], "moved">, string> = {
  taken: "Another note has that address, or used to. Choose a different one.",
  left: "This note used to be at that address, and browsers remember that it moved away. Choose a different one.",
  reserved: "The site uses that address for one of its own pages. Choose a different one.",
  invalid: "An address needs at least one letter or digit.",
  "not-found": "This note is no longer there, so its address was not changed.",
  "signed-out": "You have been signed out, so the address was not changed. Sign in from another tab, then try again.",
  failed: "The site could not change the address. Try again in a moment.",
};
const FIELD_NAME: Record<PublishableField, string> = { title: "title", summary: "summary", body: "text" };

/** "no title", "no title and no summary", "no title, no summary and no text". */
function missingListed(fields: PublishableField[]): string {
  const names = fields.map((field) => `no ${FIELD_NAME[field]}`);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const noSubscription = () => () => {};

/** False on the server and until the page's script has taken over the fields. */
function useHydrated() {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

/*
  A restore ends by loading the page again, which is the sure way to replace
  the editor's text and its undo history. The fresh page has to say that the
  restore worked, so the copy's date is left where the fresh page can find it.
  A browser that keeps nothing loses only that sentence.
*/
const restoredKey = (id: NoteId) => `studio:restored:${id}`;

function leaveRestored(id: NoteId, label: string): boolean {
  try {
    sessionStorage.setItem(restoredKey(id), label);
    return true;
  } catch {
    return false;
  }
}

function findRestored(id: NoteId): string | null {
  try {
    return sessionStorage.getItem(restoredKey(id));
  } catch {
    return null;
  }
}

function forgetRestored(id: NoteId): boolean {
  try {
    sessionStorage.removeItem(restoredKey(id));
    return true;
  } catch {
    return false;
  }
}

type Props = {
  note: EditableNote;
  /** This drawing of the page's own mark, so the desk can tell a fresh page from one Back brought (desk.ts). */
  drawn: string;
  /** The names a note can be filed under. */
  projects: string[];
  /** The note's text, rendered on the server for the preview's first showing, or why it could not be. */
  preview: StudioRender;
};

export function NoteEditor({ note, drawn, projects, preview }: Props) {
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const [deleting, setDeleting] = useState(false);
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  /** Which half is on screen where there is room for one. A wide screen shows both and ignores this. */
  const [half, setHalf] = useState<"write" | "side">("write");
  /** What the half beside the editor holds. */
  const [side, setSide] = useState<"preview" | "history">("preview");
  /** Good news that is worth a line on the page: a restore that worked. */
  const [done, setDone] = useState("");
  const desk = useNoteDesk(note, drawn);
  const { fields, deleted, state, trouble, said, say, stored, store, saveNow, unsaved, version, stop } = desk;
  /** The entry number. A note gets one the first time it is published, and from then on it cannot be deleted. */
  const { no, addressChosen } = stored;
  /** How many times this page has published or unpublished the note. The history is read again after each. */
  const [publishings, setPublishings] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const saveLine = useRef<HTMLParagraphElement>(null);
  const troubleNotice = useRef<HTMLDivElement>(null);
  const historyPanel = useRef<HTMLElement>(null);
  const deleteQuestion = useRef<HTMLDialogElement>(null);

  // Built from the desk's newest fields and not from the last render's, so two changes before a render both count.
  const { edit, view } = desk;
  const change = useCallback(
    (patch: Partial<DraftFields>) => {
      setDone("");
      edit({ ...view().fields, ...patch });
    },
    [edit, view],
  );
  const changeBody = useCallback((body: string) => change({ body }), [change]);

  useEffect(() => {
    /*
      The bar stays at the top of the window. The page is told how tall it is,
      so that a field brought into view by Tab, or the line the caret is on,
      never comes to rest behind it.
    */
    const stuck = bar.current;
    if (!stuck) return;
    const root = document.documentElement;
    const measure = () => {
      const covers = getComputedStyle(stuck).position === "sticky" ? stuck.offsetHeight : 0;
      root.style.setProperty("--stuck-top", `${covers}px`);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(stuck);
    window.addEventListener("resize", measure);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--stuck-top");
    };
  }, [deleted]);

  useEffect(() => {
    const label = findRestored(note.id);
    if (label === null) return;
    // Said a moment after the page is up. A status that is already there when a screen reader arrives is not read out.
    const timer = setTimeout(() => {
      forgetRestored(note.id);
      setDone(`Restored the copy from ${label}. The text it replaced is in the history.`);
    }, 300);
    return () => clearTimeout(timer);
  }, [note.id]);

  useEffect(() => {
    // A phone may never fire "beforeunload". A hidden page is the last moment that is sure to come.
    const onHide = () => {
      if (document.visibilityState === "hidden") void saveNow();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [saveNow]);

  useEffect(() => {
    // A link inside the site changes the page without unloading it, so the browser asks nothing.
    async function leaveFor(href: string) {
      await saveNow();
      if (unsaved() && !window.confirm(LEAVE_QUESTION)) return;
      // The note's desk keeps the text, and keeps trying to save: Back finds it still here.
      router.push(href);
    }
    function onClick(event: MouseEvent) {
      if (!unsaved() || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.origin !== window.location.origin) {
        return;
      }
      event.preventDefault();
      void leaveFor(link.pathname + link.search + link.hash);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [router, saveNow, unsaved]);

  /** Save because the owner asked, and tell a screen reader how it went: the save line is not read out by itself. */
  async function saveAndSay(fromNotice: boolean) {
    say("");
    await saveNow();
    if (unsaved()) return say("Not saved.");
    // "Try now" has gone, with the notice it was in. The focus lands on the line that now says "Saved".
    if (fromNotice) saveLine.current?.focus();
    else say("Saved.");
  }

  function onKeyDown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveAndSay(false);
    }
  }

  function discard() {
    // Stopping also withdraws the browser's "leave without saving?", which this reload would otherwise raise.
    stop();
    window.location.reload();
  }

  async function restore(revisionId: RevisionId, label: string): Promise<string | null> {
    // A restore names the version it replaces, so what was typed has to be stored first.
    await saveNow();
    if (unsaved()) {
      return "This note has text that is not saved, so nothing was restored. Wait until the top of the page says Saved, then restore again.";
    }
    const outcome = await restoreRevisionAction({ id: note.id, revisionId, baseVersion: version() }).catch(
      (): RestoreOutcome => ({ status: "failed" }),
    );
    if (outcome.status !== "restored") return NOT_RESTORED[outcome.status];
    // The editor holds the old text and its undo history. Loading the page again is the sure way to replace both.
    leaveRestored(note.id, label);
    discard();
    return null;
  }

  async function publish(): Promise<string | null> {
    // Publishing names the version it makes public, so what was typed has to be stored first.
    await saveNow();
    if (unsaved()) return `This note has text that is not saved, so nothing was published. ${NOT_SAVED_FIRST}`;
    const outcome = await publishAction({ id: note.id, baseVersion: version() }).catch(
      (): PublishOutcome => ({ status: "failed" }),
    );
    if (outcome.status === "incomplete") {
      return `Nothing was published. A note needs a title, a summary and text, and this one has ${missingListed(outcome.missing)}.`;
    }
    if (outcome.status !== "published") return NOT_PUBLISHED[outcome.status];
    store({ state: "published", no: outcome.no });
    setPublishings((count) => count + 1);
    setDone(`Published as No. ${noteNumber(outcome.no)}. It is on the site now.`);
    return null;
  }

  async function unpublish(): Promise<string | null> {
    const outcome = await unpublishAction({ id: note.id }).catch((): UnpublishOutcome => ({ status: "failed" }));
    if (outcome.status !== "unpublished") return NOT_UNPUBLISHED[outcome.status];
    store({ state: "draft" });
    setPublishings((count) => count + 1);
    setDone("Unpublished. Readers can no longer see this note. Its text and its number are kept.");
    return null;
  }

  async function changeAddress(address: string): Promise<string | null> {
    const outcome = await changeAddressAction({ id: note.id, address }).catch((): AddressOutcome => ({ status: "failed" }));
    if (outcome.status !== "moved") return NOT_MOVED[outcome.status];
    store({ slug: outcome.slug, addressChosen: true });
    setDone(
      `The address is now ${addresses.note(outcome.slug)}.${no === null ? "" : " The old address sends readers to the new one."}`,
    );
    return null;
  }

  /*
    The question is the page's own and not the browser's "OK / Cancel". Tab
    leaves the editor, and the next stop is the delete button, so someone who
    meant to indent a line and kept typing can open this by accident. The
    browser's question would take their next Enter as "OK". Here the first
    button, the one that has the focus, keeps the draft.
  */
  function askToDelete() {
    const question = deleteQuestion.current;
    if (deleting || !hydrated || !question) return;
    question.returnValue = "";
    question.showModal();
  }

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setDeleteProblem(null);
    const outcome = await deleteNoteAction({ id: note.id, baseVersion: version() }).catch(
      (): DeleteOutcome => ({ status: "failed" }),
    );
    // A note that is already gone is what was asked for.
    if (outcome.status === "deleted" || outcome.status === "not-found") {
      // Remembered on the desk, because Back shows this page again from its first copy, and it must not be an editor then.
      desk.markDeleted();
      router.push("/studio");
      return;
    }
    setDeleting(false);
    setDeleteProblem(NOT_DELETED[outcome.status]);
  }

  const show = (what: "write" | "preview" | "history") => {
    // Drawn at once, so that the focus can go to the history. On a wide screen it is a whole form of Tabs away.
    flushSync(() => {
      setHalf(what === "write" ? "write" : "side");
      if (what !== "write") setSide(what);
    });
    if (what === "history") historyPanel.current?.focus();
  };

  if (deleted) {
    return (
      <p role="status" className="notice">
        This note has been deleted.
        <Link href="/studio" className="link self-start">
          All notes
        </Link>
      </p>
    );
  }

  const tooLong = fields.body.length > BODY_LIMIT;
  const followsTitle = no === null && !addressChosen;
  /*
    What stands in the editor's place until its script arrives: the same text,
    to read. Plain text and not a field, so there is never a second control
    named "Text" in the page, not even the hidden one React keeps while the
    editor loads.
  */
  const standIn = <div className="input textarea editor-body whitespace-pre-wrap">{fields.body}</div>;

  return (
    <div className="flex flex-col gap-6" onKeyDown={onKeyDown}>
      <div ref={bar} className="editor-bar">
        <StateChip state={stored.state} />
        {/* Two sets of the same buttons, one shown at a time: on a narrow screen "Write" is a choice too. */}
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1 lg:hidden">
          {(["write", "preview", "history"] as const).map((what) => (
            <button
              key={what}
              type="button"
              className="tool"
              aria-pressed={what === "write" ? half === "write" : half === "side" && side === what}
              onClick={() => show(what)}
            >
              {LABELS[what]}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Show" className="flex gap-1 max-lg:hidden">
          {(["preview", "history"] as const).map((what) => (
            <button key={what} type="button" className="tool" aria-pressed={side === what} onClick={() => show(what)}>
              {LABELS[what]}
            </button>
          ))}
        </div>
        <SaveStatus ref={saveLine} state={state} trouble={trouble} onTrouble={() => troubleNotice.current?.focus()} />
      </div>

      <div className="flex flex-col">
        {/* Spoken and never shown: the answer owed to someone who asked for a save, or was told of a problem now over. */}
        <p role="status" className="sr-only">
          {said}
        </p>
        <p role="status" className={done === "" ? undefined : "notice notice-done mb-6"}>
          {done}
        </p>
        <SaveProblem
          ref={troubleNotice}
          trouble={trouble}
          text={fields.body}
          onRetry={() => void saveAndSay(true)}
          onDiscard={discard}
        />
      </div>

      <PublishBar
        state={stored.state}
        no={no}
        slug={stored.slug}
        ready={hydrated}
        publish={publish}
        unpublish={unpublish}
        changeAddress={changeAddress}
      />

      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2 lg:items-start">
        <div className={`flex min-w-0 flex-col gap-6 ${half === "write" ? "" : "max-lg:hidden"}`}>
          <div className="field">
            <label htmlFor={`${id}-title`}>Title</label>
            <input
              id={`${id}-title`}
              className="input editor-title"
              value={fields.title}
              maxLength={TITLE_LIMIT}
              readOnly={!hydrated}
              autoComplete="off"
              aria-describedby={followsTitle ? `${id}-address` : undefined}
              onChange={(event) => change({ title: event.target.value })}
            />
            {followsTitle && (
              <p id={`${id}-address`} className="hint">
                The note&rsquo;s address follows the title until the note is first published, or until you choose one.
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor={`${id}-summary`}>Summary</label>
            <textarea
              id={`${id}-summary`}
              className="input textarea"
              rows={2}
              value={fields.summary}
              maxLength={SUMMARY_LIMIT}
              readOnly={!hydrated}
              aria-describedby={`${id}-summary-hint`}
              onChange={(event) => change({ summary: event.target.value.replace(/[\r\n]+/g, " ") })}
            />
            <p id={`${id}-summary-hint`} className="hint">
              One or two sentences. Shown under the title, in the feed and to search engines.
            </p>
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <div className="field">
              <label htmlFor={`${id}-topic`}>Topic</label>
              <input
                id={`${id}-topic`}
                className="input"
                value={fields.topic ?? ""}
                maxLength={LABEL_LIMIT}
                readOnly={!hydrated}
                autoComplete="off"
                onChange={(event) => change({ topic: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${id}-project`}>Project</label>
              <select
                id={`${id}-project`}
                className="input"
                value={fields.project ?? ""}
                disabled={!hydrated}
                onChange={(event) => change({ project: event.target.value === "" ? null : event.target.value })}
              >
                <option value="">None</option>
                {/* A project that is no longer on the site stays selectable, so saving does not drop it. */}
                {[...new Set([...projects, ...(fields.project ? [fields.project] : [])])].map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label id={`${id}-body-label`}>Text</label>
            <Suspense fallback={standIn}>
              {hydrated ? (
                <MarkdownEditor
                  initialText={fields.body}
                  memory={desk}
                  labelledBy={`${id}-body-label`}
                  invalid={tooLong}
                  problemId={`${id}-body-problem`}
                  onChange={changeBody}
                />
              ) : (
                standIn
              )}
            </Suspense>
            {tooLong && (
              <p id={`${id}-body-problem`} className="notice-error">
                The text is {fields.body.length.toLocaleString("en")} characters long. The most that can be saved is{" "}
                {BODY_LIMIT.toLocaleString("en")}.
              </p>
            )}
          </div>

          {no === null && (
            <div className="mt-6 flex flex-col items-start gap-3 border-t-[length:var(--rule-light)] border-ink pt-6">
              <button
                type="button"
                className="btn btn-small btn-danger"
                aria-disabled={deleting || !hydrated}
                aria-describedby={`${id}-delete-hint`}
                onClick={askToDelete}
              >
                {deleting ? "Deleting…" : "Delete this draft"}
              </button>
              <p id={`${id}-delete-hint`} className="hint">
                Removes the note and its history for good. Once a note has been published it can no longer be deleted.
              </p>
              {/* Added only when there is something to say: the page has one standing alert, for saving. */}
              {deleteProblem !== null && (
                <p role="alert" className="notice">
                  {deleteProblem}
                </p>
              )}
              <dialog
                ref={deleteQuestion}
                className="dialog"
                aria-labelledby={`${id}-delete-question`}
                onClose={(event) => {
                  if (event.currentTarget.returnValue === "delete") void remove();
                }}
              >
                <form method="dialog" className="flex flex-col gap-6">
                  <p id={`${id}-delete-question`} className="text-[19px] leading-[1.4] font-bold">
                    Delete this draft and its history? This cannot be undone.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {/* First, so it is the one that has the focus when the question opens. */}
                    <button value="keep" className="btn btn-small">
                      Keep the draft
                    </button>
                    <button value="delete" className="btn btn-small btn-danger">
                      Delete it
                    </button>
                  </div>
                </form>
              </dialog>
            </div>
          )}
        </div>
        <div className={`preview-pane min-w-0 ${half === "side" ? "" : "max-lg:hidden"}`}>
          {/* The preview stays mounted while the history is open, so it has not fallen behind when it comes back. */}
          <div hidden={side !== "preview"}>
            <Preview title={fields.title} summary={fields.summary} body={fields.body} initial={preview} initialBody={note.body} />
          </div>
          {side === "history" && <History ref={historyPanel} noteId={note.id} changes={publishings} restore={restore} />}
        </div>
      </div>
    </div>
  );
}
