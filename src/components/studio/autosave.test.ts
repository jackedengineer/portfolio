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

  it("sends the newest text, not the text that failed, when both are waiting", async () => {
    const { autosave, save } = setUp([{ status: "failed" }, saved(2)]);

    autosave.edit("older");
    await vi.advanceTimersByTimeAsync(PAUSE);
    autosave.edit("newer");
    await vi.advanceTimersByTimeAsync(PAUSE);

    expect(save).toHaveBeenLastCalledWith(1, "newer");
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

  it("sends what is waiting when asked to save just before it is stopped, as the page does on leaving", async () => {
    const { autosave, save, states } = setUp([saved(2)]);

    autosave.edit("typed just before leaving");
    void autosave.saveNow();
    autosave.stop();
    await vi.advanceTimersByTimeAsync(0);

    expect(save).toHaveBeenCalledExactlyOnceWith(1, "typed just before leaving");
    // Stopped, so the answer is not reported: the page that would show it is gone.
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
