import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/db/database";
import { notes } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";
import { SIGN_IN_PATH } from "@/server/auth/paths";

const { Redirected, session, database } = vi.hoisted(() => {
  /** Stands in for the framework's redirect, which works by throwing. */
  class Redirected extends Error {
    constructor(readonly to: string) {
      super(`redirected to ${to}`);
    }
  }
  return {
    Redirected,
    session: { owner: null as { id: string } | null },
    database: { current: null as Database | null, asked: 0 },
  };
});

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
}));
vi.mock("@/server/auth/session", () => ({ currentOwner: async () => session.owner }));
vi.mock("@/db/client", () => ({
  getDb: () => {
    database.asked += 1;
    return database.current;
  },
}));

import * as actions from "./actions";

describe("the studio's actions", async () => {
  const { db, close } = await createTestDatabase();
  database.current = db;
  afterAll(close);
  beforeEach(async () => {
    await emptyTables(db);
    database.asked = 0;
    session.owner = null;
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  const noteCount = async () => (await db.select({ id: notes.id }).from(notes)).length;

  /*
    Runs against every export, so an action added later is covered without
    anyone remembering to add a test. An action answers a signed-out caller
    in one of two ways: it sends them to sign in, or, when a redirect would
    throw away text on screen, it returns { status: "signed-out" }.
  */
  it.each(Object.entries(actions))("%s refuses a signed-out caller before it reaches the database", async (_name, action) => {
    const run = action as (...input: unknown[]) => Promise<unknown>;
    const outcome = await run().then(
      (value) => value,
      (error: unknown) => error,
    );

    if (outcome instanceof Redirected) expect(outcome.to).toBe(SIGN_IN_PATH);
    else expect(outcome).toEqual({ status: "signed-out" });
    expect(database.asked).toBe(0);
    expect(await noteCount()).toBe(0);
  });

  describe("createNoteAction", () => {
    it("starts one draft for the owner and opens it", async () => {
      session.owner = { id: "owner" };

      const outcome = await actions.createNoteAction().catch((error: unknown) => error);

      const [note] = await db.select({ id: notes.id }).from(notes);
      expect(await noteCount()).toBe(1);
      expect(outcome).toBeInstanceOf(Redirected);
      expect((outcome as InstanceType<typeof Redirected>).to).toBe(`/studio/notes/${note.id}`);
    });

    it("logs the new note's id", async () => {
      session.owner = { id: "owner" };
      await actions.createNoteAction().catch(() => {});

      const [note] = await db.select({ id: notes.id }).from(notes);
      const lines = vi.mocked(console.info).mock.calls.map(([line]) => JSON.parse(String(line)));
      expect(lines).toEqual([expect.objectContaining({ event: "note.created", note: note.id })]);
    });
  });
});
