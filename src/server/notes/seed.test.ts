import path from "node:path";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { notes, revisions } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";

import { createNote, listPublished } from "./notes";
import { assertSeedAllowed, readSampleFiles, seedSamples } from "./seed";

const samplesDir = path.join(process.cwd(), "content", "samples");

describe("seeding the sample notes", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(() => emptyTables(db));

  it("publishes the four samples with their own numbers and dates, marked as samples", async () => {
    const result = await seedSamples(db, await readSampleFiles(samplesDir));

    expect(result.created).toHaveLength(4);
    expect(result.skipped).toEqual([]);
    const published = await listPublished(db);
    expect(published.map((n) => n.no)).toEqual([4, 3, 2, 1]);
    expect(published.every((n) => n.sample)).toBe(true);
    expect(published.find((n) => n.no === 3)).toMatchObject({
      slug: "a-like-is-a-pull-request",
      title: "A like is a pull request",
      topic: "Data model",
      project: "Merge",
      publishedAt: new Date("2026-11-24T00:00:00Z"),
    });
  });

  it("changes nothing when it runs a second time", async () => {
    const files = await readSampleFiles(samplesDir);
    await seedSamples(db, files);
    const before = [await db.select().from(notes), await db.select().from(revisions)];

    const again = await seedSamples(db, files);

    expect(again.created).toEqual([]);
    expect(again.skipped).toHaveLength(4);
    expect([await db.select().from(notes), await db.select().from(revisions)]).toEqual(before);
  });

  it("leaves a note alone when its address is already in use", async () => {
    await createNote(db, { title: "A like is a pull request" });
    const result = await seedSamples(db, await readSampleFiles(samplesDir));
    expect(result.skipped).toEqual(["a-like-is-a-pull-request"]);
    expect((await listPublished(db)).map((n) => n.no)).toEqual([4, 2, 1]);
  });

  describe("where it may run", () => {
    const local = "postgres://u:p@127.0.0.1:5432/portfolio_dev";
    const remote = "postgres://u:p@ep-cool-1234.aws.neon.tech/site";

    it("runs against a database on this machine", () => {
      expect(() => assertSeedAllowed({ env: {}, url: local })).not.toThrow();
      expect(() => assertSeedAllowed({ env: { NODE_ENV: "development" }, url: local })).not.toThrow();
    });

    it("refuses to run in production, whatever else is said", () => {
      expect(() => assertSeedAllowed({ env: { NODE_ENV: "production" }, url: local, allowRemote: true })).toThrow(
        "refuses to run in production",
      );
    });

    it("refuses a database on another machine unless that is asked for", () => {
      expect(() => assertSeedAllowed({ env: {}, url: remote })).toThrow("--remote");
      expect(() => assertSeedAllowed({ env: {}, url: remote, allowRemote: true })).not.toThrow();
    });
  });
});
