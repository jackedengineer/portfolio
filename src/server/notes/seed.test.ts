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

  it("refuses to run in production", () => {
    expect(() => assertSeedAllowed({ NODE_ENV: "production" })).toThrow("refuses to run in production");
    expect(() => assertSeedAllowed({ NODE_ENV: "development" })).not.toThrow();
    expect(() => assertSeedAllowed({})).not.toThrow();
  });
});
