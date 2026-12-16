"use client";

import { CopyButton } from "@/components/copy-button";

/** "Copy link" and "Copy as Markdown" for a note, given its address and its Markdown copy's address. */
export function NoteActions({ link, markdown }: { link: string; markdown: string }) {
  const className = "link cursor-pointer text-left text-[16px]";
  return (
    <div className="flex flex-col border-t-[length:var(--rule-light)] border-ink pt-2">
      <CopyButton label="Copy link" className={className} text={() => Promise.resolve(link)} />
      <CopyButton
        label="Copy as Markdown"
        className={className}
        text={async () => {
          const response = await fetch(markdown);
          if (!response.ok) throw new Error(`No Markdown at ${markdown}`);
          return response.text();
        }}
      />
    </div>
  );
}
