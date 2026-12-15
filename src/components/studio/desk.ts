import type { NoteId } from "@/db/ids";
import type { DraftFields, EditableNote, Standing } from "@/server/notes/types";

import type { Autosave, SaveState } from "./autosave";
import type { SaveTrouble } from "./save-status";

/*
  A note's desk: what an open note holds in this tab, kept for as long as the
  tab keeps the site's script, which ends at a reload or a sign-out.

  The framework takes a page down when it is left, and Back shows it again
  from the copy it was first drawn from. For an editor that copy is out of
  date: it has neither what was typed since nor the version the saves have
  reached, and the text may not even be stored yet. So the text, the saving and
  the editor's undo history live here, outside the page, and the page picks
  them up again when it comes back.
  https://nextjs.org/docs/app/guides/preserving-ui-state
*/

/** What the editor's page shows. A new object after every change, so React can tell that it changed. */
export type DeskView = {
  fields: DraftFields;
  state: SaveState;
  /** A save that was not stored. It stands through every retry until a save gets through. */
  trouble: SaveTrouble | null;
  /** For a screen reader only: the answer owed to someone who asked for a save, or who was told of a problem now over. */
  said: string;
  /** Where the note stands. Each save reports it, and publishing, unpublishing and moving change it. */
  stored: Standing;
  deleted: boolean;
};

export type Desk = {
  readonly id: NoteId;
  view: () => DeskView;
  subscribe: (listener: () => void) => () => void;
  /** Call on every change, with all of the fields as they now are. */
  edit: (fields: DraftFields) => void;
  say: (text: string) => void;
  /** For what changes where the note stands without a save: publishing, unpublishing, moving. */
  store: (change: Partial<Standing>) => void;
  saveNow: () => Promise<void>;
  unsaved: () => boolean;
  version: () => number;
  /** Stops saving for good, as for a note whose newest text is somewhere else. */
  stop: () => void;
  /** The note is gone. Saving stops, and the page says so from now on. */
  markDeleted: () => void;
  /** The editor's text, caret and undo history, in the editor's own JSON, from when it was last taken down. */
  keptEditor: () => unknown;
  keepEditor: (json: unknown) => void;
  /** While a page shows this desk it is never dropped. Returns what to call when the page goes. */
  attach: () => () => void;
};

export type MakeAutosave = (options: {
  id: NoteId;
  version: number;
  onState: (state: SaveState) => void;
  onSaved: (standing: Standing) => void;
}) => Autosave<DraftFields>;

/** A desk as the store holds it: it also knows whether a page is showing it. */
type Held = Desk & { onScreen: () => boolean };

const standingOf = ({ slug, state, no, addressChosen }: EditableNote): Standing => ({ slug, state, no, addressChosen });

function createDesk(note: EditableNote, makeAutosave: MakeAutosave): Held {
  let view: DeskView = {
    fields: { title: note.title, summary: note.summary, topic: note.topic, project: note.project, body: note.body },
    state: { phase: "saved", at: null },
    trouble: null,
    said: "",
    stored: standingOf(note),
    deleted: false,
  };
  const listeners = new Set<() => void>();
  let editor: unknown = null;
  let pages = 0;
  /** A problem was read out, and nobody has been told yet that it is over. */
  let owed = false;

  function change(patch: Partial<DeskView>) {
    view = { ...view, ...patch };
    for (const listener of listeners) listener();
  }

  const autosave = makeAutosave({
    id: note.id,
    version: note.version,
    onState: (state) => {
      if (state.phase === "waiting" || state.phase === "stopped") {
        owed = true;
        change({ state, trouble: state });
      } else if (state.phase === "saved") {
        change({ state, trouble: null, ...(owed ? { said: "Saved. The earlier problem is over." } : {}) });
        owed = false;
      } else {
        change({ state });
      }
    },
    onSaved: ({ slug, state, no, addressChosen }) => change({ stored: { slug, state, no, addressChosen } }),
  });

  return {
    id: note.id,
    view: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    edit(fields) {
      change({ fields });
      autosave.edit(fields);
    },
    say: (said) => change({ said }),
    store: (patch) => change({ stored: { ...view.stored, ...patch } }),
    saveNow: () => autosave.saveNow(),
    unsaved: () => autosave.unsaved(),
    version: () => autosave.version(),
    stop: () => autosave.stop(),
    markDeleted() {
      autosave.stop();
      change({ deleted: true });
    },
    keptEditor: () => editor,
    keepEditor(json) {
      editor = json;
    },
    attach() {
      pages += 1;
      let attached = true;
      return () => {
        if (attached) pages -= 1;
        attached = false;
      };
    },
    onScreen: () => pages > 0,
  };
}

/**
 * The desks of the notes opened in this tab, newest last. A note's desk is
 * the newest this tab knows of it, so it is kept over the page's copy unless
 * the page brings a newer version and nothing here is waiting to be stored.
 *
 * Publishing, unpublishing and moving change where a note stands without
 * changing its version, so a page of the same version can still know more:
 * one drawn after another tab published the note. Each drawing of the page
 * carries its own mark, `drawn`. A mark this tab has not seen is a page drawn
 * just now, and the desk takes where the note stands from it. A mark it has
 * seen is a copy Back brought, which may be older than the desk.
 */
export function createDesks({ makeAutosave, keep = 10 }: { makeAutosave: MakeAutosave; keep?: number }) {
  const desks = new Map<NoteId, Held>();
  const seen = new Set<string>();

  function dropOldest() {
    for (const [id, desk] of desks) {
      if (desks.size <= keep) return;
      if (desk.unsaved() || desk.onScreen()) continue;
      desk.stop();
      desks.delete(id);
    }
  }

  return {
    take(note: EditableNote, drawn?: string): Desk {
      const fresh = drawn !== undefined && !seen.has(drawn);
      if (drawn !== undefined) seen.add(drawn);
      const kept = desks.get(note.id);
      if (kept) {
        desks.delete(note.id);
        if (kept.view().deleted || kept.unsaved() || kept.version() >= note.version) {
          if (fresh && !kept.view().deleted && !kept.unsaved() && kept.version() === note.version) kept.store(standingOf(note));
          desks.set(note.id, kept);
          return kept;
        }
        kept.stop();
      }
      const desk = createDesk(note, makeAutosave);
      desks.set(note.id, desk);
      dropOldest();
      return desk;
    },
    size: () => desks.size,
  };
}

/** A desk that is never kept, for the page as the server draws it: a server serves everyone, and remembers no one's text. */
export function lonelyDesk(note: EditableNote, makeAutosave: MakeAutosave): Desk {
  return createDesk(note, makeAutosave);
}
