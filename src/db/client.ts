import "server-only";

import { readDatabaseEnv } from "@/server/env";
import { onWorkers, perRequest } from "@/server/runtime";

import { connect } from "./connect";
import type { Database } from "./database";

const shared = globalThis as typeof globalThis & { jackedengineerDb?: Database };

/* On Workers: a pool per request, through Hyperdrive. https://opennext.js.org/cloudflare/howtos/db */
const requestDb = perRequest((env) => connect(env.HYPERDRIVE.connectionString, { throughHyperdrive: true }).db);

/**
  The app's database. On Workers, one pool per request; under Node (dev, build), one pool per process,
  kept across hot reloads in development.
*/
export function getDb(): Database {
  if (onWorkers()) return requestDb();
  shared.jackedengineerDb ??= connect(readDatabaseEnv().DATABASE_URL).db;
  return shared.jackedengineerDb;
}
