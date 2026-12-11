"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { saveDraftAction } from "@/app/studio/actions";
import type { NoteId } from "@/db/ids";
import type { DraftFields, SaveOutcome, Standing } from "@/server/notes/types";

import { type Autosave, createAutosave, type SaveState } from "./autosave";
import type { SaveTrouble } from "./save-status";

/** True only when the site answers that there is no session. Unreachable counts as "cannot tell", which is false. */
async function signedOut(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/get-session", { headers: { accept: "application/json" } });
    return response.ok && (await response.json()) === null;
  } catch {
    return false;
  }
}

async function send(id: NoteId, baseVersion: number, fields: DraftFields): Promise<SaveOutcome> {
  try {
    return await saveDraftAction({ id, baseVersion, fields });
  } catch {
    // A save sent after the session ended is turned away before the action runs, and arrives
    // here as an error like any failed request. Ask which it was, so the editor can say.
    return { status: (await signedOut()) ? "signed-out" : "failed" };
  }
}

/**
 * Makes the browser ask before the tab is closed or reloaded, for as long as
 * the text is not stored. That is not the same as "while the editor is on
 * screen": a note that was left is hidden with its text, and may still be
 * trying to save. So the question belongs to the autosave and not to an effect.
 */
function withLeaveQuestion(create: (onState: (state: SaveState) => void) => Autosave<DraftFields>): Autosave<DraftFields> {
  const ask = (event: BeforeUnloadEvent) => event.preventDefault();
  const autosave = create((state) => {
    if (state.phase === "saved") window.removeEventListener("beforeunload", ask);
    else window.addEventListener("beforeunload", ask);
  });
  return {
    ...autosave,
    stop() {
      autosave.stop();
      window.removeEventListener("beforeunload", ask);
    },
  };
}

/**
 * Autosave for one note, as React state. Where the note stands comes back
 * with each save: its address, its state, its entry number and whether its
 * address was chosen. Another tab may have changed any of them.
 *
 * `trouble` is a save that was not stored. It stands through every retry until
 * a save gets through, so its notice is said once and does not come and go.
 * `said` is for a screen reader only: the answer owed to someone who asked for
 * a save, or who was told of a problem that is now over.
 */
export function useAutosave(note: { id: NoteId; version: number } & Standing) {
  const [state, setState] = useState<SaveState>({ phase: "saved", at: null });
  const [trouble, setTrouble] = useState<SaveTrouble | null>(null);
  const [said, say] = useState("");
  const [stored, setStored] = useState<Standing>({
    slug: note.slug,
    state: note.state,
    no: note.no,
    addressChosen: note.addressChosen,
  });
  const autosave = useRef<Autosave<DraftFields> | null>(null);
  // Only the version the page was loaded with matters. Later versions come back from the saves.
  const loadedVersion = useRef(note.version);

  useEffect(() => {
    /*
      Made once and kept. The framework hides a page that is left and shows the
      same page again on the way back, text and all, running this effect anew.
      A new autosave would start from the version the page loaded with, and
      every save after the return would be refused as out of date.
      https://nextjs.org/docs/app/guides/preserving-ui-state
    */
    const current = (autosave.current ??= withLeaveQuestion((onState) => {
      /** A problem was read out, and nobody has been told yet that it is over. */
      let owed = false;
      return createAutosave<DraftFields>({
        version: loadedVersion.current,
        save: (baseVersion, fields) => send(note.id, baseVersion, fields),
        onState: (next) => {
          setState(next);
          onState(next);
          if (next.phase === "waiting" || next.phase === "stopped") {
            owed = true;
            setTrouble(next);
          } else if (next.phase === "saved") {
            setTrouble(null);
            if (owed) say("Saved. The earlier problem is over.");
            owed = false;
          }
        },
        onSaved: ({ slug, state, no, addressChosen }) => setStored({ slug, state, no, addressChosen }),
      });
    }));
    return () => {
      // Hidden or gone: send what is waiting. It keeps trying in the background until the text is stored.
      void current.saveNow();
    };
  }, [note.id]);

  return {
    state,
    trouble,
    said,
    say,
    stored,
    /** For what changes where the note stands without a save: publishing, unpublishing, moving. */
    store: useCallback((change: Partial<Standing>) => setStored((now) => ({ ...now, ...change })), []),
    edit: useCallback((fields: DraftFields) => autosave.current?.edit(fields), []),
    saveNow: useCallback(async () => autosave.current?.saveNow(), []),
    unsaved: useCallback(() => autosave.current?.unsaved() ?? false, []),
    version: useCallback(() => autosave.current?.version() ?? loadedVersion.current, []),
    stop: useCallback(() => autosave.current?.stop(), []),
  };
}
