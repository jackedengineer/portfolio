"use client";

import { type MouseEvent, type ReactNode, useEffect, useState } from "react";

import { previewAction } from "@/app/studio/actions";
import type { PreviewOutcome } from "@/server/notes/types";

/** How long typing must stop before the preview is rendered again, in milliseconds. */
const PAUSE = 400;

type Props = {
  title: string;
  summary: string;
  body: string;
  /** The text as the server rendered it when the page was loaded, so the preview is there from the start. */
  initial: ReactNode;
};

/** The note as a reader will see it. The server renders it, with the code the public page uses. */
export function Preview({ title, summary, body, initial }: Props) {
  const [shown, setShown] = useState({ body, content: initial });
  const [failed, setFailed] = useState(false);
  const behind = shown.body !== body;

  useEffect(() => {
    if (!behind) return;
    // Only the answer to the newest text is shown. An older answer that arrives late is dropped.
    let newest = true;
    const timer = setTimeout(async () => {
      const outcome = await previewAction({ body }).catch((): PreviewOutcome => ({ status: "failed" }));
      if (!newest) return;
      setFailed(outcome.status !== "rendered");
      if (outcome.status === "rendered") setShown({ body, content: outcome.content });
    }, PAUSE);
    return () => {
      newest = false;
      clearTimeout(timer);
    };
  }, [behind, body]);

  // A link followed inside the preview would replace the editor. Open it beside the editor instead.
  function openBeside(event: MouseEvent) {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!(link instanceof HTMLAnchorElement) || link.getAttribute("href")?.startsWith("#")) return;
    event.preventDefault();
    window.open(link.href, "_blank", "noopener");
  }

  return (
    <section aria-label="Preview" className="sheet preview flex flex-col gap-6" onClickCapture={openBeside}>
      <p className="label label-lg">Preview</p>
      <p className="text-[clamp(28px,3vw,40px)] leading-none font-black tracking-[-0.02em] text-balance">
        {title.trim() === "" ? <span className="text-dim">Untitled</span> : title}
      </p>
      {summary.trim() !== "" && <p className="text-[19px] leading-[1.4]">{summary}</p>}
      <p role="status" className={failed ? "notice-error" : "sr-only"}>
        {failed ? "The preview could not be updated. It shows older text." : ""}
      </p>
      <div className="note-body" aria-busy={behind}>
        {shown.content}
      </div>
    </section>
  );
}
