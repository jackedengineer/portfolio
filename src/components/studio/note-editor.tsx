"use client";

import { useRouter } from "next/navigation";
import {
  type KeyboardEvent,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { BODY_LIMIT, LABEL_LIMIT, SUMMARY_LIMIT, TITLE_LIMIT } from "@/server/notes/input";
import type { DraftFields, EditableNote } from "@/server/notes/types";

import { StateChip } from "./note-list";
import { Preview } from "./preview";
import { SaveProblem, SaveStatus } from "./save-status";
import { useAutosave } from "./use-autosave";

// Its own file of script, fetched when an editor page opens. No public page asks for it.
const MarkdownEditor = lazy(() => import("./markdown-editor"));

const LEAVE_QUESTION = "This note has text that is not saved. Leave without saving it?";
const noSubscription = () => () => {};

/** False on the server and until the page's script has taken over the fields. */
function useHydrated() {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

type Props = {
  note: EditableNote;
  /** The names a note can be filed under. */
  projects: string[];
  /** The note's text, rendered on the server for the preview's first showing. */
  preview: ReactNode;
};

export function NoteEditor({ note, projects, preview }: Props) {
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const [fields, setFields] = useState<DraftFields>({
    title: note.title,
    summary: note.summary,
    topic: note.topic,
    project: note.project,
    body: note.body,
  });
  const [copied, setCopied] = useState(false);
  /** Which half is on screen where there is room for one. A wide screen shows both and ignores this. */
  const [view, setView] = useState<"write" | "preview">("write");
  const { state, stored, edit, saveNow, unsaved, stop } = useAutosave(note);
  /** Set when the owner has chosen to leave, so the browser's own question is not asked as well. */
  const leaving = useRef(false);

  function change(patch: Partial<DraftFields>) {
    const next = { ...fields, ...patch };
    setFields(next);
    edit(next);
  }

  // The editor is created once and keeps the function it was given, so it is handed one that always sees the latest fields.
  const changeRef = useRef(change);
  useEffect(() => {
    changeRef.current = change;
  });

  const clean = state.phase === "saved";

  useEffect(() => {
    if (clean) return;
    const ask = (event: BeforeUnloadEvent) => {
      if (!leaving.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [clean]);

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
      leaving.current = true;
      stop();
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
  }, [router, saveNow, stop, unsaved]);

  function onKeyDown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveNow();
    }
  }

  async function copyText() {
    await navigator.clipboard.writeText(fields.body);
    setCopied(true);
  }

  function discard() {
    leaving.current = true;
    stop();
    window.location.reload();
  }

  const tooLong = fields.body.length > BODY_LIMIT;
  /*
    What stands in the editor's place until its script arrives: the same text,
    to read. Plain text and not a field, so there is never a second control
    named "Text" in the page, not even the hidden one React keeps while the
    editor loads.
  */
  const standIn = <div className="input textarea editor-body whitespace-pre-wrap">{fields.body}</div>;

  return (
    <div className="flex flex-col gap-6" onKeyDown={onKeyDown}>
      <div className="editor-bar">
        <StateChip state={stored.state} />
        <div role="group" aria-label="Show" className="flex gap-1 lg:hidden">
          {(["write", "preview"] as const).map((half) => (
            <button
              key={half}
              type="button"
              className="tool"
              aria-pressed={view === half}
              onClick={() => setView(half)}
            >
              {half === "write" ? "Write" : "Preview"}
            </button>
          ))}
        </div>
        <SaveStatus state={state} />
      </div>

      <SaveProblem state={state} onRetry={() => void saveNow()} onCopy={() => void copyText()} onDiscard={discard} copied={copied} />

      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2 lg:items-start">
        <div className={`flex min-w-0 flex-col gap-6 ${view === "write" ? "" : "max-lg:hidden"}`}>
          <div className="field">
            <label htmlFor={`${id}-title`}>Title</label>
            <input
              id={`${id}-title`}
              className="input editor-title"
              value={fields.title}
              maxLength={TITLE_LIMIT}
              readOnly={!hydrated}
              autoComplete="off"
              aria-describedby={`${id}-address`}
              onChange={(event) => change({ title: event.target.value })}
            />
            <p id={`${id}-address`} className="hint">
              Address: <span className="font-mono break-all text-ink">/notes/{stored.slug}</span>.
              {note.no === null && <> It follows the title until the note is first published.</>}
            </p>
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
                  initialText={note.body}
                  labelledBy={`${id}-body-label`}
                  onChange={(body) => changeRef.current({ body })}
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
        </div>
        <div className={`preview-pane min-w-0 ${view === "preview" ? "" : "max-lg:hidden"}`}>
          <Preview title={fields.title} summary={fields.summary} body={fields.body} initial={preview} />
        </div>
      </div>
    </div>
  );
}
