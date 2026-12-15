"use client";

import { type FormEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { addresses } from "@/lib/addresses";
import { noteNumber } from "@/lib/note-format";
import { TITLE_LIMIT } from "@/server/notes/limits";
import type { NoteState } from "@/server/notes/types";

type Props = {
  state: NoteState;
  /** The entry number, kept even while the note is not public. Null until the note is first published. */
  no: number | null;
  slug: string;
  /** False until the page's script has taken over. */
  ready: boolean;
  /** Each resolves to a sentence saying why it could not be done, or null when it was. */
  publish: () => Promise<string | null>;
  unpublish: () => Promise<string | null>;
  changeAddress: (address: string) => Promise<string | null>;
};

function standing(state: NoteState, no: number | null): string {
  if (state === "published") return `Public as No. ${noteNumber(no ?? 0)}. Readers see this text.`;
  if (state === "changed") {
    return `Public as No. ${noteNumber(no ?? 0)}. Readers see the text as it was last published, without your changes.`;
  }
  if (no !== null) return `Not public. It was No. ${noteNumber(no)}, and gets that number back when it is published again.`;
  return "Not public. Readers cannot see this note.";
}

/**
 * Where a note stands with readers, and the three things that change it:
 * publishing, unpublishing and moving it to another address.
 */
export function PublishBar({ state, no, slug, ready, publish, unpublish, changeAddress }: Props) {
  const id = useId();
  const [busy, setBusy] = useState<"publish" | "unpublish" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const question = useRef<HTMLDialogElement>(null);
  const isPublic = state !== "draft";

  async function run(what: "publish" | "unpublish") {
    if (busy !== null || !ready) return;
    setBusy(what);
    setProblem(null);
    setProblem(await (what === "publish" ? publish() : unpublish()));
    setBusy(null);
  }

  /*
    Unpublishing breaks every link to the note until it is published again, so
    it asks first. The first button, the one with the focus, leaves it public.
  */
  function askToUnpublish() {
    const dialog = question.current;
    if (busy !== null || !ready || !dialog) return;
    dialog.returnValue = "";
    dialog.showModal();
  }

  return (
    <section aria-label="Publishing" className="publish-bar">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <p className="min-w-0 flex-[1_1_18rem]">{standing(state, no)}</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {isPublic && (
            // In a new tab, and said so: followed in this one it would replace the editor.
            <a href={addresses.note(slug)} target="_blank" rel="noopener" className="link">
              View on the site<span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          {isPublic && (
            <button type="button" className="btn btn-small btn-danger" aria-disabled={busy !== null || !ready} onClick={askToUnpublish}>
              {busy === "unpublish" ? "Unpublishing…" : "Unpublish"}
            </button>
          )}
          {state !== "published" && (
            <button type="button" className="btn btn-small" aria-disabled={busy !== null || !ready} onClick={() => void run("publish")}>
              {busy === "publish" ? "Publishing…" : state === "changed" ? "Publish changes" : "Publish"}
            </button>
          )}
        </div>
      </div>

      {/* Added only when there is something to say: the page has one standing alert, for saving. */}
      {problem !== null && (
        <p role="alert" className="notice">
          {problem}
        </p>
      )}

      <AddressForm slug={slug} everPublic={no !== null} ready={ready} changeAddress={changeAddress} />

      <dialog
        ref={question}
        className="dialog"
        aria-labelledby={`${id}-question`}
        onClose={(event) => {
          if (event.currentTarget.returnValue === "unpublish") void run("unpublish");
        }}
      >
        <form method="dialog" className="flex flex-col gap-6">
          <p id={`${id}-question`} className="text-[19px] leading-[1.4] font-bold">
            Take this note off the site? Its address will say “not found” until you publish it again.
          </p>
          <div className="flex flex-wrap gap-3">
            {/* First, so it is the one that has the focus when the question opens. */}
            <button value="keep" className="btn btn-small">
              Keep it public
            </button>
            <button value="unpublish" className="btn btn-small btn-danger">
              Unpublish it
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}

type AddressProps = Pick<Props, "slug" | "ready" | "changeAddress"> & {
  /** True for a note with an entry number: readers may have its address, so the old one is kept as a redirect. */
  everPublic: boolean;
};

/** The note's address, and a small form to choose another. Closed until asked for: it is rarely needed. */
function AddressForm({ slug, everPublic, ready, changeAddress }: AddressProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(slug);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);

  function show() {
    if (!ready) return;
    // Drawn at once, so that the focus can go to the field.
    flushSync(() => {
      setAddress(slug);
      setProblem(null);
      setOpen(true);
    });
    field.current?.select();
  }

  function close() {
    flushSync(() => setOpen(false));
    opener.current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const refused = await changeAddress(address);
    setBusy(false);
    if (refused === null) close();
    else setProblem(refused);
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-x-4">
        <span>
          <span className="hint">Address: </span>
          <span className="font-mono wrap-anywhere">{addresses.note(slug)}</span>
        </span>
        {!open && (
          <button ref={opener} type="button" className="tool" aria-disabled={!ready} onClick={show}>
            Change the address
          </button>
        )}
      </p>
      {open && (
        <form className="flex max-w-[34rem] flex-col gap-3" onSubmit={(event) => void submit(event)}>
          <div className="field">
            <label htmlFor={`${id}-address`}>New address</label>
            <input
              ref={field}
              id={`${id}-address`}
              className="input font-mono"
              value={address}
              maxLength={TITLE_LIMIT}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-describedby={problem === null ? `${id}-address-hint` : `${id}-address-hint ${id}-address-problem`}
              aria-invalid={problem !== null}
              onChange={(event) => setAddress(event.target.value)}
            />
            <p id={`${id}-address-hint`} className="hint">
              Lowercase words joined by hyphens. Anything else you type is tidied into that.{" "}
              {everPublic
                ? "The old address will send readers to the new one for good, so the note cannot move back to it later."
                : "Nobody has seen the old address, so it is simply replaced."}
            </p>
          </div>
          {problem !== null && (
            <p id={`${id}-address-problem`} role="alert" className="notice-error">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button className="btn btn-small" aria-disabled={busy}>
              {busy ? "Saving…" : "Save the address"}
            </button>
            <button type="button" className="tool" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
