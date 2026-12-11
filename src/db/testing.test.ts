import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "./testing";

describe("createTestDatabase", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);

  it("gives a working in-memory Postgres", async () => {
    const result = await db.execute(sql`select 1 + 1 as two`);
    expect(result).toMatchObject({ rows: [{ two: 2 }] });
  });
});
