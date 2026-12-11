import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type * as schema from "./schema";

/*
  The one database type the rest of the code sees. The app passes a `pg` pool
  and tests pass an in-memory PGlite, so data functions take this as their
  first argument and never import a driver.
*/
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
