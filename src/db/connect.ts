import path from "node:path";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

import type { Database } from "./database";
import * as schema from "./schema";

type Connection = {
  db: Database;
  pool: Pool;
  /** Apply the migrations in drizzle/. The same thing `pnpm db:migrate` does. */
  migrate: () => Promise<void>;
};

/** Open a pool on a connection string. Used by the app and by the command-line scripts. */
export function connect(url: string): Connection {
  const pool = new Pool({
    connectionString: url,
    max: 5,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 10_000,
    application_name: "jackedengineer",
  });
  // An idle connection the server drops would otherwise crash the process as an unhandled error.
  pool.on("error", () => console.error(JSON.stringify({ event: "database.pool_error" })));
  const db = drizzle(pool, { schema });
  return { db, pool, migrate: () => migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") }) };
}
