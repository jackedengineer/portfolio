"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { saveDraftAction } from "@/app/studio/actions";
import type { NoteId } from "@/db/ids";
import type { DraftFields, EditableNote, SaveOutcome } from "@/server/notes/types";

import { type Autosave, createAutosave, type SaveState } from "./autosave";
import { createDesks, type Desk, type DeskView, lonelyDesk, type MakeAutosave } from "./desk";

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
 * screen": a note that was left keeps its text on its desk, and may still be
 * trying to save. So the question belongs to the autosave and not to a page.
 */
const makeAutosave: MakeAutosave = ({ id, version, onState, onSaved }) => {
  const ask = (event: BeforeUnloadEvent) => event.preventDefault();
  const autosave: Autosave<DraftFields> = createAutosave<DraftFields>({
    version,
    save: (baseVersion, fields) => send(id, baseVersion, fields),
    onState: (state: SaveState) => {
      onState(state);
      if (state.phase === "saved") window.removeEventListener("beforeunload", ask);
      else window.addEventListener("beforeunload", ask);
    },
    onSaved,
  });
  return {
    ...autosave,
    stop() {
      autosave.stop();
      window.removeEventListener("beforeunload", ask);
    },
  };
};

const desks = createDesks({ makeAutosave });

/**
 * A note's desk, as React state. The page that shows it has to be keyed on the
 * note, so that a different note gets a different desk.
 */
export function useNoteDesk(note: EditableNote, drawn: string): Desk & DeskView {
  const [desk] = useState(() => (typeof window === "undefined" ? lonelyDesk(note, makeAutosave) : desks.take(note, drawn)));
  const view = useSyncExternalStore(desk.subscribe, desk.view, desk.view);

  useEffect(() => {
    const detach = desk.attach();
    return () => {
      detach();
      // Gone from the screen: send what is waiting. It keeps trying in the background until the text is stored.
      void desk.saveNow();
    };
  }, [desk]);

  return { ...desk, ...view };
}
