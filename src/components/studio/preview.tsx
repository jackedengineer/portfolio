"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { previewAction } from "@/app/studio/actions";
import type { PreviewOutcome, StudioRender } from "@/server/notes/types";

import { openBeside } from "./open-beside";

/** How long typing must stop before the preview is rendered again, in milliseconds. */
const PAUSE = 400;

type NotDrawn = Exclude<PreviewOutcome["status"], "rendered">;

const WHY_NOT: Record<NotDrawn, string> = {
  "too-heavy":
    "The site gave up on drawing this text: it takes too long, or it is nested too deep. Look for a long run of *, _ or [ characters, or for quotes inside quotes many levels down. Readers could not be shown it either.",
  failed: "The preview could not be updated.",
  "signed-out": "You have been signed out, so the preview has stopped. Sign in from another tab, then go on typing.",
  invalid: "The preview could not be updated: the text is too long, or it holds a character that cannot be stored.",
};

type Props = {
  title: string;
  summary: string;
  body: string;
  /** The text as the server rendered it when the page was loaded, so the preview is there from the start. */
  initial: StudioRender;
  /**
   * The text `initial` was drawn from. It can differ from `body`: after Back, or with text not yet saved,
   * the editor holds newer text than the page was drawn with, and the preview then asks for a new drawing.
   */
  initialBody: string;
};

/** The note as a reader will see it. The server renders it, with the code the public page uses. */
export function Preview({ title, summary, body, initial, initialBody }: Props) {
  const id = useId();
  const [shown, setShown] = useState<{ body: string; content: ReactNode }>({
    body: initialBody,
    content: initial.status === "rendered" ? initial.content : null,
  });
  const [whyNot, setWhyNot] = useState<NotDrawn | null>(initial.status === "rendered" ? null : initial.status);
  /** The newest text, the text last sent, and whether an answer is still on its way. */
  const flight = useRef({ wanted: body, asked: initialBody, busy: false });

  useEffect(() => {
    const now = flight.current;
    now.wanted = body;
    if (now.asked === body) return;

    /*
      One request at a time. Drawing a long text can take the server seconds,
      and requests sent meanwhile would queue up behind it, with the saves
      behind them. When an answer arrives, only the newest text is sent next.
    */
    async function catchUp() {
      if (now.busy) return;
      now.busy = true;
      try {
        while (now.asked !== now.wanted) {
          const text = now.wanted;
          now.asked = text;
          const outcome = await previewAction({ body: text }).catch((): PreviewOutcome => ({ status: "failed" }));
          if (outcome.status === "rendered") setShown({ body: text, content: outcome.content });
          setWhyNot(outcome.status === "rendered" ? null : outcome.status);
        }
      } finally {
        now.busy = false;
      }
    }

    const timer = setTimeout(() => void catchUp(), PAUSE);
    return () => clearTimeout(timer);
  }, [body]);

  const behind = shown.body !== body;

  return (
    // It can take the focus so that the keyboard can scroll it: beside the editor it scrolls by itself.
    <section aria-labelledby={`${id}-label`} tabIndex={0} className="sheet preview flex flex-col gap-6">
      <p id={`${id}-label`} className="label label-lg">
        Preview
      </p>
      <h2 className="text-[clamp(28px,3vw,40px)] leading-none font-black tracking-[-0.02em] text-balance">
        {title.trim() === "" ? <span className="text-dim">Untitled</span> : title}
      </h2>
      {summary.trim() !== "" && <p className="text-[19px] leading-[1.4]">{summary}</p>}
      <p role="status" className={whyNot === null ? "sr-only" : "notice-error"}>
        {whyNot !== null && WHY_NOT[whyNot]}
        {whyNot !== null && behind && shown.content !== null && " What is shown is older text."}
      </p>
      {/* A link followed here would replace the editor. */}
      <div className="note-body" aria-busy={behind && whyNot === null} onClickCapture={openBeside}>
        {shown.content}
      </div>
    </section>
  );
}
