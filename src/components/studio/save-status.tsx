import Link from "next/link";
import type { ReactNode } from "react";

import { SIGN_IN_PATH } from "@/server/auth/paths";

import type { SaveState } from "./autosave";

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
      return state.why === "failed" ? "Not saved. Trying again…" : "Not saved";
    case "stopped":
      return "Not saved";
  }
}

/**
 * The line that always says whether the text is saved. It is not a live
 * region: it changes every second while typing, and a screen reader should
 * not read that out. Problems are announced by SaveProblem below.
 */
export function SaveStatus({ state }: { state: SaveState }) {
  return (
    <p className="save-status" data-phase={state.phase}>
      {statusText(state)}
    </p>
  );
}

type ProblemProps = {
  state: SaveState;
  onRetry: () => void;
  onCopy: () => void;
  onDiscard: () => void;
  copied: boolean;
};

/** What went wrong with saving, what happened to the text, and what to do. Empty when nothing is wrong. */
export function SaveProblem({ state, onRetry, onCopy, onDiscard, copied }: ProblemProps) {
  let message: ReactNode = null;
  let actions: ReactNode = null;

  const copy = (
    <button type="button" className="btn btn-small" onClick={onCopy}>
      {copied ? "Copied" : "Copy my text"}
    </button>
  );
  const retry = (
    <button type="button" className="btn btn-small" onClick={onRetry}>
      Try now
    </button>
  );

  if (state.phase === "waiting" && state.why === "failed") {
    message = "The last save did not reach the site. Your text is still here and will be sent again.";
    actions = retry;
  } else if (state.phase === "waiting" && state.why === "signed-out") {
    message = "Your session has ended, so this text is not saved. Sign in from another tab and it will be.";
    actions = (
      <>
        <Link href={SIGN_IN_PATH} target="_blank" className="link">
          Sign in in a new tab
        </Link>
        {retry}
      </>
    );
  } else if (state.phase === "waiting" && state.why === "invalid") {
    message =
      "The site refused this text: a field is too long, or it holds a character that cannot be stored. Change it and it will be saved.";
  } else if (state.phase === "stopped" && state.why === "conflict") {
    message =
      "This note was changed somewhere else, in another tab or on another device. Nothing was overwritten, and the text here is not saved.";
    actions = (
      <>
        {copy}
        <button type="button" className="link cursor-pointer" onClick={onDiscard}>
          Discard my text and load the saved version
        </button>
      </>
    );
  } else if (state.phase === "stopped" && state.why === "not-found") {
    message = "This note no longer exists, so the text here cannot be saved.";
    actions = copy;
  }

  // The element is always present, so the message is announced when it appears.
  return (
    <div role="alert" className={message === null ? undefined : "notice"}>
      {message !== null && (
        <>
          <p>{message}</p>
          {actions !== null && <div className="flex flex-wrap items-center gap-x-6 gap-y-2">{actions}</div>}
        </>
      )}
    </div>
  );
}
