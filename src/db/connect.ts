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

/** How long a query may run before the client gives up on it. */
const QUERY_TIMEOUT_MS = 10_000;

/**
  Open a pool on a connection string. Used by the app and by the command-line scripts.

  `throughHyperdrive` is for a Worker's request. Hyperdrive pools in transaction mode and does not support
  per-session settings, so this pool sends none; the server-side statement timeout is set on the database
  role instead (docs/runbook.md). The runtime closes a request's connections when the request ends, so the
  pool starts no idle timer that could outlive it and never closes a connection itself.
  https://developers.cloudflare.com/hyperdrive/reference/supported-databases-and-features/
  https://developers.cloudflare.com/hyperdrive/concepts/connection-lifecycle/
*/
export function connect(url: string, { throughHyperdrive = false } = {}): Connection {
  const pool = new Pool(
    throughHyperdrive
      ? { connectionString: url, max: 5, idleTimeoutMillis: 0, connectionTimeoutMillis: 5_000, query_timeout: QUERY_TIMEOUT_MS }
      : {
          connectionString: url,
          max: 5,
          connectionTimeoutMillis: 5_000,
          idleTimeoutMillis: 30_000,
          statement_timeout: QUERY_TIMEOUT_MS,
          application_name: "jackedengineer",
        },
  );
  // An idle connection the server drops would otherwise crash the process as an unhandled error.
  pool.on("error", (error) => {
    if (throughHyperdrive && closedAtRequestEnd(error)) return;
    console.error(JSON.stringify({ event: "database.pool_error" }));
  });
  const db = drizzle(pool, { schema });
  return { db, pool, migrate: () => migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") }) };
}

/*
  When a Worker's request ends, the runtime closes its sockets, and pg-cloudflare (1.4.1) reports its own
  socket closing as this error on every connection. Nothing has failed: the request's work is done. Matched
  exactly, so any other error on an idle connection is still logged.
*/
function closedAtRequestEnd(error: Error): boolean {
  return error.name === "TypeError" && error.message === "This socket has been closed.";
}
