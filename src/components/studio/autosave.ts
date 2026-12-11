import type { SaveOutcome } from "@/server/notes/types";

/**
 * Where the text on screen stands against the text that is stored.
 * - "stopped": this tab will not save again. Its text is older than what is stored, or the note is gone.
 * - "waiting": the last save did not get through. The text is kept and sent again.
 */
export type SaveState =
  | { phase: "saved"; at: Date | null }
  | { phase: "dirty" }
  | { phase: "saving" }
  | { phase: "stopped"; why: "conflict" | "not-found" }
  | { phase: "waiting"; why: "failed" | "signed-out" | "invalid" };

type Saved = Extract<SaveOutcome, { status: "saved" }>;

type Options<Fields> = {
  /** The note's version when the page was loaded. */
  version: number;
  save: (baseVersion: number, fields: Fields) => Promise<SaveOutcome>;
  onState: (state: SaveState) => void;
  onSaved?: (saved: Saved) => void;
  /** How long typing must stop before a save, in milliseconds. */
  pause?: number;
  /** How long to wait before sending a failed save again. It doubles after each failure, up to a minute. */
  retryAfter?: number;
};

export type Autosave<Fields> = {
  /** Call on every change, with all of the fields as they now are. */
  edit: (fields: Fields) => void;
  /**
   * Save without waiting for a pause, and go on until text typed meanwhile is
   * stored too. Resolves when nothing is left to send, or a save was not stored.
   */
  saveNow: () => Promise<void>;
  /** True while anything on screen is not stored. */
  unsaved: () => boolean;
  /** The version the stored text is at: the one the page loaded, or the one the last save returned. */
  version: () => number;
  /** Cancel what is scheduled and report nothing further. A save already on its way still arrives. */
  stop: () => void;
};

const LONGEST_RETRY = 60_000;

/**
 * Decides when the editor's text is sent, and what to do with each answer.
 * One save is on its way at a time, because each must carry the version the
 * one before it returned. It knows nothing about React or the network, so the
 * tests can drive it with a fake clock.
 */
export function createAutosave<Fields>(options: Options<Fields>): Autosave<Fields> {
  const { save, onState, onSaved, pause = 800, retryAfter = 5_000 } = options;
  let base = options.version;
  /** The newest text that has not been sent yet. */
  let waiting: { fields: Fields } | undefined;
  /**
   * Text that was sent and got no answer. It may have been stored: an answer
   * can be lost on its way back. It is sent again before anything newer,
   * because the site answers text it already holds with the version that text
   * is stored at, and newer text sent from the old version would be refused.
   */
  let inDoubt: { fields: Fields } | undefined;
  let flight: Promise<unknown> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryIn = retryAfter;
  let state: SaveState = { phase: "saved", at: null };
  let off = false;

  function set(next: SaveState) {
    state = next;
    onState(next);
  }

  function sendAfter(delay: number) {
    clearTimeout(timer);
    timer = setTimeout(() => void send(), delay);
  }

  async function send(): Promise<void> {
    clearTimeout(timer);
    const sent = inDoubt ?? waiting;
    if (off || flight !== undefined || sent === undefined || state.phase === "stopped") return;

    if (sent === waiting) waiting = undefined;
    set({ phase: "saving" });
    // A save that throws, such as a request that never left, counts as failed.
    const request = (async () => save(base, sent.fields))().catch((): SaveOutcome => ({ status: "failed" }));
    flight = request;
    const outcome = await request;
    flight = undefined;
    if (off) return;

    if (outcome.status === "saved") {
      base = outcome.version;
      inDoubt = undefined;
      retryIn = retryAfter;
      onSaved?.(outcome);
      if (waiting === undefined) return set({ phase: "saved", at: outcome.savedAt });
      set({ phase: "dirty" });
      return sendAfter(pause);
    }

    if (outcome.status === "failed" || outcome.status === "signed-out") {
      inDoubt = sent;
      set({ phase: "waiting", why: outcome.status });
      sendAfter(retryIn);
      retryIn = Math.min(retryIn * 2, LONGEST_RETRY);
      return;
    }

    // Answered and not stored, so it is still unsaved, unless newer text arrived while it was on its way.
    inDoubt = undefined;
    waiting ??= sent;
    if (outcome.status === "conflict" || outcome.status === "not-found") {
      return set({ phase: "stopped", why: outcome.status });
    }
    // Refused as it stands. Sending the same text again would be refused again, so this waits for an edit.
    set({ phase: "waiting", why: outcome.status });
  }

  async function saveAll(): Promise<void> {
    // Sent once whatever went before, so that asking is a way to try again. After that, only while there is newer text.
    do {
      while (flight !== undefined) await flight;
      await send();
    } while (!off && (flight !== undefined || (state.phase === "dirty" && waiting !== undefined)));
  }

  return {
    edit(fields) {
      waiting = { fields };
      if (off || state.phase === "stopped" || flight !== undefined) return;
      set({ phase: "dirty" });
      sendAfter(pause);
    },
    // With nothing on its way the save is sent before this returns. A page that is closing relies on that.
    saveNow: saveAll,
    unsaved: () => waiting !== undefined || inDoubt !== undefined || flight !== undefined,
    version: () => base,
    stop() {
      off = true;
      clearTimeout(timer);
    },
  };
}
