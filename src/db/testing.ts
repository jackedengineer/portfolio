import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { Database } from "./database";
import * as schema from "./schema";

/** A fresh Postgres that lives in memory, for tests. Close it when the test file is done. */
export async function createTestDatabase(): Promise<{ db: Database; close: () => Promise<void> }> {
  const client = new PGlite();
  const db: Database = drizzle(client, { schema });
  return { db, close: () => client.close() };
}
