import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SaveOutcome } from "@/server/notes/types";

import { createAutosave, type SaveState } from "./autosave";

const PAUSE = 800;
const RETRY = 5_000;
const at = new Date("2026-03-01T10:00:00Z");
const saved = (version: number): SaveOutcome => ({
  status: "saved",
  version,
  savedAt: at,
  slug: "a-note",
  state: "draft",
  no: null,
  addressChosen: false,
});

/** A save the test finishes by hand, to stand for a request that is still on its way. */
function held() {
  let finish: (outcome: SaveOutcome) => void = () => {};
  const promise = new Promise<SaveOutcome>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

function setUp(answers: Array<SaveOutcome | Promise<SaveOutcome> | Error>) {
  const states: SaveState[] = [];
  const save = vi.fn(async (): Promise<SaveOutcome> => {
    const answer = answers.shift();
    if (answer === undefined) throw new Error("the test did not expect another save");
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const onSaved = vi.fn();
  const autosave = createAutosave<string>({
    version: 1,
    save,
    onState: (state) => states.push(state),
    onSaved,
    pause: PAUSE,
    retryAfter: RETRY,
  });
  return { autosave, save, states, onSaved, phases: () => states.map((state) => state.phase) };
}

describe("autosave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves once, a pause after the last edit, and says each step", async () => {
    const { autosave, save, phases, states } = setUp([saved(2)]);

    autosave.edit("a");
    await vi.advanceTimersByTimeAsync(PAUSE - 1);
    autosave.edit("ab");
    await vi.advanceTimersByTimeAsync(PAUSE - 1);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(save).toHaveBeenCalledExactlyOnceWith(1, "ab");
    expect(phases()).toEqual(["dirty", "dirty", "saving", "saved"]);
    expect(states.at(-1)).toEqual({ phase: "saved", at });
    expect(autosave.unsaved()).toBe(false);
  });

  it("sends each save from the version the one before returned", async () => {
    const { autosave, save, onSaved } = setUp([saved(2), saved(3)]);

    autosave.edit("first");
    await vi.advanceTimersByTimeAsync(PAUSE);
    autosave.edit("second");
    await vi.advanceTimersByTimeAsync(PAUSE);

    expect(save).toHaveBeenNthCalledWith(2, 2, "second");
    expect(onSaved).toHaveBeenCalledTimes(2);
  });

  it("never has two saves on their way, and sends text typed meanwhile afterwards", async () => {
    const first = held();
    const { autosave, save, states } = setUp([first.promise, saved(3)]);

    autosave.edit("first");
    await vi.advanceTimersByTimeAsync(PAUSE);
    autosave.edit("typed while saving");
    await vi.advanceTimersByTimeAsync(PAUSE * 3);
    expect(save).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toEqual({ phase: "saving" });

    first.finish(saved(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toEqual({ phase: "dirty" });
    expect(autosave.unsaved()).toBe(true);
    await vi.advanceTimersByTimeAsync(PAUSE);

    expect(save).toHaveBeenNthCalledWith(2, 2, "typed while saving");
    expect(states.at(-1)).toEqual({ phase: "saved", at });
  });

  it.each(["conflict", "not-found"] as const)("stops for good on %s and keeps the text as unsaved", async (status) => {
    const { autosave, save, states } = setUp([{ status }]);

    autosave.edit("mine");
    await vi.advanceTimersByTimeAsync(PAUSE);
    autosave.edit("mine, and more");
    await vi.advanceTimersByTimeAsync(RETRY * 20);
    await autosave.saveNow();

    expect(save).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toEqual({ phase: "stopped", why: status });
    expect(autosave.unsaved()).toBe(true);
  });

  it("tries a failed save again later with the same text, waiting longer each time", async () => {
    const { autosave, save, states } = setUp([{ status: "failed" }, { status: "failed" }, saved(2)]);

    autosave.edit("text");
    await vi.advanceTimersByTimeAsync(PAUSE);
    expect(states.at(-1)).toEqual({ phase: "waiting", why: "failed" });
    expect(autosave.unsaved()).toBe(true);

    await vi.advanceTimersByTimeAsync(RETRY);
    expect(save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RETRY);
    expect(save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RETRY);

    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenLastCalledWith(1, "text");
    expect(states.at(-1)).toEqual({ phase: "saved", at });
  });

  it("treats a save that never reached the server as failed", async () => {
    const { autosave, states } = setUp([new Error("network down")]);

    autosave.edit("text");
    await vi.advanceTimersByTimeAsync(PAUSE);

    expect(states.at(-1)).toEqual({ phase: "waiting", why: "failed" });
  });

  it("keeps trying while signed out, so signing in from another tab is enough", async () => {
    const { autosave, save, states } = setUp([{ status: "signed-out" }, saved(2)]);

    autosave.edit("text");
    await vi.advanceTimersByTimeAsync(PAUSE);
    expect(states.at(-1)).toEqual({ phase: "waiting", why: "signed-out" });
    await vi.advanceTimersByTimeAsync(RETRY);

    expect(save).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toEqual({ phase: "saved", at });
  });

  it("does not send refused text again until it changes", async () => {
    const { autosave, save, states } = setUp([{ status: "invalid" }, saved(2)]);

    autosave.edit("too long");
    await vi.advanceTimersByTimeAsync(PAUSE);
    await vi.advanceTimersByTimeAsync(RETRY * 20);
    expect(save).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toEqual({ phase: "waiting", why: "invalid" });

    autosave.edit("shorter");
    await vi.advanceTimersByTimeAsync(PAUSE);

    expect(save).toHaveBeenLastCalledWith(1, "shorter");
  });

  /*
    A save with no answer may have been stored all the same: the answer can be
    lost on its way back. Newer text sent from the old version would then be
    refused as out of date, with nobody else having touched the note. The same
    text sent again cannot be: the site answers with the version it is stored at.
  */
  it.each(["failed", "signed-out"] as const)(
    "after %s, sends the text that got no answer again before any newer text",
    async (status) => {
      const { autosave, save, states } = setUp([{ status }, saved(2), saved(3)]);

      autosave.edit("older");
      await vi.advanceTimersByTimeAsync(PAUSE);
      autosave.edit("newer");
      await vi.advanceTimersByTimeAsync(PAUSE);

      expect(save).toHaveBeenNthCalledWith(2, 1, "older");
      expect(autosave.unsaved()).toBe(true);
      await vi.advanceTimersByTimeAsync(PAUSE);

      expect(save).toHaveBeenNthCalledWith(3, 2, "newer");
      expect(states.at(-1)).toEqual({ phase: "saved", at });
      expect(autosave.unsaved()).toBe(false);
    },
  );

  it("sends text again when its save never reached the server, before any newer text", async () => {
    const { autosave, save } = setUp([new Error("offline"), saved(2), saved(3)]);

    autosave.edit("older");
    await vi.advanceTimersByTimeAsync(PAUSE);
    autosave.edit("newer");
    await autosave.saveNow();

    expect(save.mock.calls).toEqual([
      [1, "older"],
      [1, "older"],
      [2, "newer"],
    ]);
  });

  it("keeps both texts as unsaved when the one sent again is refused as out of date", async () => {
    const { autosave, save, states } = setUp([{ status: "failed" }, { status: "conflict" }]);

    autosave.edit("older");
    await vi.advanceTimersByTimeAsync(PAUSE);
    autosave.edit("newer");
    await vi.advanceTimersByTimeAsync(RETRY * 20);

    expect(save).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toEqual({ phase: "stopped", why: "conflict" });
    expect(autosave.unsaved()).toBe(true);
  });

  it("does not send refused text again once newer text has replaced it", async () => {
    const { autosave, save } = setUp([{ status: "invalid" }, saved(2)]);

    autosave.edit("too long");
    await vi.advanceTimersByTimeAsync(PAUSE);
    autosave.edit("shorter");
    await autosave.saveNow();

    // Refused text was never stored, so there is nothing in doubt to send again.
    expect(save.mock.calls).toEqual([
      [1, "too long"],
      [1, "shorter"],
    ]);
  });

  it("saves at once when asked, without waiting for the pause", async () => {
    const { autosave, save } = setUp([saved(2)]);

    autosave.edit("text");
    await autosave.saveNow();

    expect(save).toHaveBeenCalledExactlyOnceWith(1, "text");
    expect(autosave.unsaved()).toBe(false);
    await vi.advanceTimersByTimeAsync(PAUSE * 2);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("when asked to save at once during a save, waits for it and then sends what was typed since", async () => {
    const first = held();
    const { autosave, save } = setUp([first.promise, saved(3)]);

    autosave.edit("first");
    await vi.advanceTimersByTimeAsync(PAUSE);
    autosave.edit("second");
    const asked = autosave.saveNow();
    first.finish(saved(2));
    await asked;

    expect(save).toHaveBeenNthCalledWith(2, 2, "second");
    expect(autosave.unsaved()).toBe(false);
  });

  it("when asked to save at once, goes on until text typed during that save is stored too", async () => {
    const first = held();
    const { autosave, save } = setUp([first.promise, saved(3)]);

    autosave.edit("first");
    const asked = autosave.saveNow();
    autosave.edit("typed while saving");
    first.finish(saved(2));
    await asked;

    expect(save).toHaveBeenNthCalledWith(2, 2, "typed while saving");
    expect(autosave.unsaved()).toBe(false);
  });

  it("answers everyone who asked for a save at once only when the text is stored", async () => {
    const first = held();
    const { autosave, save } = setUp([first.promise, saved(3)]);
    const answered: string[] = [];

    autosave.edit("first");
    const one = autosave.saveNow().then(() => answered.push(`one, unsaved: ${autosave.unsaved()}`));
    autosave.edit("second");
    const two = autosave.saveNow().then(() => answered.push(`two, unsaved: ${autosave.unsaved()}`));
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toEqual([]);

    first.finish(saved(2));
    await Promise.all([one, two]);

    expect(answered.sort()).toEqual(["one, unsaved: false", "two, unsaved: false"]);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("when asked to save at once after a failure, tries once and leaves the next try to the clock", async () => {
    const { autosave, save, states } = setUp([{ status: "failed" }, { status: "failed" }, saved(2)]);

    autosave.edit("text");
    await vi.advanceTimersByTimeAsync(PAUSE);
    await autosave.saveNow();

    expect(save).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toEqual({ phase: "waiting", why: "failed" });
    await vi.advanceTimersByTimeAsync(RETRY * 2);
    expect(states.at(-1)).toEqual({ phase: "saved", at });
  });

  it("goes on trying by itself after a page that is being left asked for a save", async () => {
    const { autosave, save, states } = setUp([{ status: "failed" }, { status: "failed" }, saved(2)]);

    autosave.edit("typed just before leaving");
    // A page that is left asks once and is hidden. Nothing on it will ask again.
    void autosave.saveNow();
    await vi.advanceTimersByTimeAsync(RETRY * 3);

    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenLastCalledWith(1, "typed just before leaving");
    expect(states.at(-1)).toEqual({ phase: "saved", at });
    expect(autosave.unsaved()).toBe(false);
  });

  it("knows the version the stored text is at, for a change that must name it", async () => {
    const { autosave } = setUp([saved(2), { status: "failed" }]);
    expect(autosave.version()).toBe(1);

    autosave.edit("first");
    await autosave.saveNow();
    expect(autosave.version()).toBe(2);

    autosave.edit("second");
    await autosave.saveNow();
    expect(autosave.version()).toBe(2);
  });

  it("has nothing to send when nothing was typed", async () => {
    const { autosave, save } = setUp([]);
    await autosave.saveNow();
    expect(save).not.toHaveBeenCalled();
    expect(autosave.unsaved()).toBe(false);
  });

  it("lets a save that is on its way arrive after it is stopped, and reports nothing more", async () => {
    const { autosave, save, states } = setUp([saved(2)]);

    autosave.edit("typed just before stopping");
    void autosave.saveNow();
    autosave.stop();
    await vi.advanceTimersByTimeAsync(RETRY * 20);

    expect(save).toHaveBeenCalledExactlyOnceWith(1, "typed just before stopping");
    // Stopped, so the answer is not reported: whoever stopped it has no use for it.
    expect(states.at(-1)).toEqual({ phase: "saving" });
  });

  it("sends nothing after it is stopped", async () => {
    const { autosave, save, states } = setUp([]);

    autosave.edit("text");
    autosave.stop();
    await vi.advanceTimersByTimeAsync(RETRY * 20);

    expect(save).not.toHaveBeenCalled();
    expect(states).toEqual([{ phase: "dirty" }]);
  });
});
