import Link from "next/link";
import type { ReactNode, Ref } from "react";

import { CopyButton } from "@/components/copy-button";
import { SIGN_IN_PATH } from "@/server/auth/paths";
import { BODY_LIMIT } from "@/server/notes/limits";

import type { SaveState } from "./autosave";

/** A save that was not stored. It stands until a save gets through. */
export type SaveTrouble = Extract<SaveState, { phase: "waiting" | "stopped" }>;

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

function statusText(state: SaveState): string {
  switch (state.phase) {
    case "saved":
      return state.at ? `Saved at ${clock.format(state.at)}` : "Saved";
    case "dirty":
      return "Not saved yet";
    case "saving":
      return "Saving…";
    case "waiting":
    case "stopped":
      return "Not saved";
  }
}

type StatusProps = {
  state: SaveState;
  trouble: SaveTrouble | null;
  /** Take the owner to the notice that says what went wrong. */
  onTrouble: () => void;
  ref?: Ref<HTMLParagraphElement>;
};

/**
 * The line that always says whether the text is saved. It is not a live
 * region: it changes every second while typing, and a screen reader should
 * not read that out. It can take the focus, which is how "saved after all"
 * is told to someone who has just pressed "Try now".
 *
 * While a save problem stands, the line is a button to the notice about it.
 * The notice sits at the top of the form and scrolls away; this line does not.
 */
export function SaveStatus({ state, trouble, onTrouble, ref }: StatusProps) {
  return (
    <p ref={ref} tabIndex={-1} className="save-status" data-phase={trouble?.phase ?? state.phase}>
      {trouble === null ? (
        statusText(state)
      ) : (
        <button type="button" className="tool" onClick={onTrouble}>
          Not saved. What to do
        </button>
      )}
    </p>
  );
}

type ProblemProps = {
  trouble: SaveTrouble | null;
  /** The note's text: what "Copy my text" copies, and what is counted when the text is too long. */
  text: string;
  onRetry: () => void;
  onDiscard: () => void;
  ref?: Ref<HTMLDivElement>;
};

function explain({ trouble, text, onRetry, onDiscard }: Omit<ProblemProps, "ref">): { message: string; actions: ReactNode } | null {
  if (trouble === null) return null;

  const copy = <CopyButton text={text} label="Copy my text" className="btn btn-small" />;
  const retry = (
    <button type="button" className="btn btn-small" onClick={onRetry}>
      Try now
    </button>
  );

  if (trouble.phase === "stopped") {
    if (trouble.why === "not-found") {
      return { message: "This note no longer exists, so the text here cannot be saved. You can copy your text.", actions: copy };
    }
    return {
      message:
        "This note was changed somewhere else, in another tab or on another device. Nothing was overwritten, and the text here is not saved. You can copy your text, or discard it and load the saved version.",
      actions: (
        <>
          {copy}
          <button type="button" className="link cursor-pointer" onClick={onDiscard}>
            Discard my text and load the saved version
          </button>
        </>
      ),
    };
  }

  switch (trouble.why) {
    case "failed":
      return {
        message: "The last save did not reach the site. Your text is still here and will be sent again.",
        actions: retry,
      };
    case "signed-out":
      return {
        message: "You have been signed out, so this text is not saved. Sign in from another tab and it will be.",
        actions: (
          <>
            <Link href={SIGN_IN_PATH} target="_blank" className="link">
              Sign in in a new tab
            </Link>
            {retry}
          </>
        ),
      };
    case "invalid":
      // The other fields cannot be typed past their limits, so "too long" is always the text.
      return {
        message:
          text.length > BODY_LIMIT
            ? `The text is too long to save: ${text.length.toLocaleString("en")} characters, and the most is ${BODY_LIMIT.toLocaleString("en")}. Shorten it and it will be saved.`
            : "The site refused this text: it holds a character that cannot be stored. Change it and it will be saved.",
        actions: null,
      };
  }
}

/**
 * What went wrong with saving, what happened to the text, and what to do.
 * Empty when nothing is wrong. The same problem is not said twice: it stands,
 * unchanged, through every retry until a save gets through.
 */
export function SaveProblem({ ref, ...about }: ProblemProps) {
  const said = explain(about);
  return (
    <div ref={ref} tabIndex={-1} className={said === null ? undefined : "notice"}>
      {/*
        Always present, so the message is announced when it appears. The
        buttons stay outside it: a label that changes, such as "Copied", must
        not be read out as part of an alert.
      */}
      <p role="alert">{said?.message}</p>
      {said !== null && said.actions !== null && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">{said.actions}</div>
      )}
    </div>
  );
}
