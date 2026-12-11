"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { saveDraftAction } from "@/app/studio/actions";
import type { NoteId } from "@/db/ids";
import type { DraftFields, NoteState, SaveOutcome } from "@/server/notes/types";

import { type Autosave, createAutosave, type SaveState } from "./autosave";

/** False only when the site answers that there is no session. Unreachable counts as "cannot tell". */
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

/** Autosave for one note, as React state. The note's address and state come back with each save. */
export function useAutosave(note: { id: NoteId; version: number; slug: string; state: NoteState }) {
  const [state, setState] = useState<SaveState>({ phase: "saved", at: null });
  const [stored, setStored] = useState({ slug: note.slug, state: note.state });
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
    const current = (autosave.current ??= createAutosave<DraftFields>({
      version: loadedVersion.current,
      save: (baseVersion, fields) => send(note.id, baseVersion, fields),
      onState: setState,
      onSaved: ({ slug, state }) => setStored({ slug, state }),
    }));
    return () => {
      // Hidden or gone: send what is waiting. It keeps trying in the background until the text is stored.
      void current.saveNow();
    };
  }, [note.id]);

  return {
    state,
    stored,
    edit: useCallback((fields: DraftFields) => autosave.current?.edit(fields), []),
    saveNow: useCallback(async () => autosave.current?.saveNow(), []),
    unsaved: useCallback(() => autosave.current?.unsaved() ?? false, []),
    version: useCallback(() => autosave.current?.version() ?? loadedVersion.current, []),
    stop: useCallback(() => autosave.current?.stop(), []),
  };
}
