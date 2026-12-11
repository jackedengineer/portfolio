import "server-only";

import { readDatabaseEnv } from "@/server/env";

import { connect } from "./connect";
import type { Database } from "./database";

const shared = globalThis as typeof globalThis & { jackedengineerDb?: Database };

/** The app's database. One pool per server process, kept across hot reloads in development. */
export function getDb(): Database {
  shared.jackedengineerDb ??= connect(readDatabaseEnv().DATABASE_URL).db;
  return shared.jackedengineerDb;
}
