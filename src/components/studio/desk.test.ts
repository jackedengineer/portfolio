import { describe, expect, it, vi } from "vitest";

import { noteId } from "@/db/ids";
import type { DraftFields, EditableNote } from "@/server/notes/types";

import type { Autosave, SaveState } from "./autosave";
import { createDesks, type MakeAutosave } from "./desk";

const ID_A = noteId.parse("00000000-0000-4000-8000-00000000000a");

function aNote(overrides: Partial<EditableNote> = {}): EditableNote {
  return {
    id: ID_A,
    slug: "a-note",
    addressChosen: false,
    title: "A note",
    summary: "",
    topic: null,
    project: null,
    body: "",
    version: 1,
    no: null,
    state: "draft",
    updatedAt: new Date("2026-12-01T00:00:00Z"),
    ...overrides,
  };
}

const idOf = (n: number) => noteId.parse(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

/** An autosave that stores nothing by itself. A test says what the site answered through `report`. */
function fakeAutosaves() {
  const made: Array<{
    autosave: Autosave<DraftFields>;
    edits: DraftFields[];
    report: (state: SaveState) => void;
    stopped: () => boolean;
    setUnsaved: (value: boolean) => void;
    setVersion: (value: number) => void;
  }> = [];
  const make: MakeAutosave = ({ version, onState }) => {
    let unsaved = false;
    let stopped = false;
    let current = version;
    const edits: DraftFields[] = [];
    const autosave: Autosave<DraftFields> = {
      edit: (fields) => {
        edits.push(fields);
        unsaved = true;
      },
      saveNow: vi.fn(async () => {}),
      unsaved: () => unsaved,
      version: () => current,
      stop: () => {
        stopped = true;
      },
    };
    made.push({
      autosave,
      edits,
      report: onState,
      stopped: () => stopped,
      setUnsaved: (value) => {
        unsaved = value;
      },
      setVersion: (value) => {
        current = value;
      },
    });
    return autosave;
  };
  return { make, made };
}

describe("the desk", () => {
  it("is the same one each time the same note's page is opened, with what was typed on it", () => {
    const { make } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    const first = desks.take(aNote());
    first.edit({ title: "A note", summary: "", topic: null, project: null, body: "Typed before leaving." });
    // Back gives the page as it first came, with no text.
    const again = desks.take(aNote());

    expect(again).toBe(first);
    expect(again.view().fields.body).toBe("Typed before leaving.");
  });

  it("starts from the page when the page brings a newer version and nothing here is waiting to be stored", () => {
    const { make, made } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    const first = desks.take(aNote({ body: "Old." }));
    const fresh = desks.take(aNote({ version: 4, body: "Written in another tab." }));

    expect(fresh).not.toBe(first);
    expect(fresh.view().fields.body).toBe("Written in another tab.");
    expect(made[0]?.stopped()).toBe(true);
  });

  it("takes where the note stands from a freshly drawn page, as after a publish in another tab", () => {
    const { make } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    desks.take(aNote(), "first drawing");
    // Another tab published it: the same text and version, now public with an entry number.
    const again = desks.take(aNote({ state: "published", no: 7, slug: "a-note" }), "second drawing");

    expect(again.view().stored).toMatchObject({ state: "published", no: 7 });
  });

  it("does not take where the note stands from a page Back brings, which may be older than the desk", () => {
    const { make } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    const desk = desks.take(aNote(), "first drawing");
    desk.store({ state: "published", no: 7 });
    // Back shows the page as it was first drawn, from before the publish.
    const again = desks.take(aNote(), "first drawing");

    expect(again.view().stored).toMatchObject({ state: "published", no: 7 });
  });

  it("does not take where the note stands from a page while text here waits to be stored", () => {
    const { make, made } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    const desk = desks.take(aNote(), "first drawing");
    desk.edit({ title: "A note", summary: "", topic: null, project: null, body: "Not stored yet." });
    made[0]?.setUnsaved(true);
    const again = desks.take(aNote({ state: "published", no: 7 }), "second drawing");

    expect(again.view().stored).toMatchObject({ state: "draft", no: null });
  });

  it("keeps text that is not stored, even when the page brings a newer version", () => {
    const { make } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    const first = desks.take(aNote());
    first.edit({ title: "A note", summary: "", topic: null, project: null, body: "Not stored yet." });
    const again = desks.take(aNote({ version: 4, body: "Written in another tab." }));

    // The save that follows is refused as out of date, and the editor says so: nothing typed is thrown away.
    expect(again).toBe(first);
    expect(again.view().fields.body).toBe("Not stored yet.");
  });

  it("stays deleted, so Back does not make a deleted note an editor again", () => {
    const { make, made } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    desks.take(aNote()).markDeleted();

    expect(desks.take(aNote()).view().deleted).toBe(true);
    expect(made[0]?.stopped()).toBe(true);
  });

  it("keeps a save problem, so the page says it again on the way back", () => {
    const { make, made } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    desks.take(aNote());
    made[0]?.report({ phase: "waiting", why: "failed" });

    expect(desks.take(aNote()).view().trouble).toEqual({ phase: "waiting", why: "failed" });
  });

  it("says once that a problem is over when a save gets through after it", () => {
    const { make, made } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });
    const desk = desks.take(aNote());

    made[0]?.report({ phase: "waiting", why: "failed" });
    made[0]?.report({ phase: "saved", at: new Date() });
    expect(desk.view().trouble).toBeNull();
    expect(desk.view().said).toBe("Saved. The earlier problem is over.");
  });

  it("tells whoever is listening about each change", () => {
    const { make } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });
    const desk = desks.take(aNote());
    const heard = vi.fn();
    const stop = desk.subscribe(heard);

    desk.store({ state: "published", no: 7 });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(desk.view().stored).toEqual({ slug: "a-note", state: "published", no: 7, addressChosen: false });

    stop();
    desk.say("Saved.");
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("keeps the editor's text and undo history between visits", () => {
    const { make } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make });

    desks.take(aNote()).keepEditor({ doc: "Typed.", history: "…" });
    expect(desks.take(aNote()).keptEditor()).toEqual({ doc: "Typed.", history: "…" });
  });

  it("keeps at most ten notes, dropping the oldest that have nothing unsaved and are not on screen", () => {
    const { make, made } = fakeAutosaves();
    const desks = createDesks({ makeAutosave: make, keep: 10 });

    const unsaved = desks.take(aNote({ id: idOf(1) }));
    unsaved.edit({ title: "1", summary: "", topic: null, project: null, body: "Not stored." });
    const onScreen = desks.take(aNote({ id: idOf(2) }));
    const detach = onScreen.attach();
    for (let n = 3; n <= 12; n++) desks.take(aNote({ id: idOf(n) }));

    expect(desks.size()).toBe(10);
    expect(desks.take(aNote({ id: idOf(1) }))).toBe(unsaved);
    expect(desks.take(aNote({ id: idOf(2) }))).toBe(onScreen);
    // Notes 3 and 4 were the oldest that could go. Their saving is stopped with them.
    expect(made[2]?.stopped()).toBe(true);
    expect(made[3]?.stopped()).toBe(true);
    detach();
  });
});
