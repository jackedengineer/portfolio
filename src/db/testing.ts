import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import type { Database } from "./database";
import * as schema from "./schema";

/**
 * A fresh Postgres that lives in memory, with the project's real migrations
 * applied. Close it when the test file is done.
 */
export async function createTestDatabase(): Promise<{ db: Database; close: () => Promise<void> }> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  return { db, close: () => client.close() };
}

/** Empty every table, so each test starts from nothing without paying for a new database. */
export async function emptyTables(db: Database): Promise<void> {
  await db.execute(sql`
    do $$
    declare names text;
    begin
      select string_agg(format('%I', tablename), ', ') into names from pg_tables where schemaname = 'public';
      if names is not null then execute 'truncate table ' || names || ' restart identity cascade'; end if;
    end $$;
  `);
}
