import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import type { Database } from "./database";
import * as schema from "./schema";

/** Open a pool on a connection string. Used by the app and by the command-line scripts. */
export function connect(url: string): { db: Database; pool: Pool } {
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
  return { db: drizzle(pool, { schema }), pool };
}
