import path from "node:path";

import { sql } from "drizzle-orm";

import { connect } from "@/db/connect";
import { readDatabaseEnv } from "@/server/env";
import { createNote } from "@/server/notes/notes";
import { readSampleFiles, seedSamples } from "@/server/notes/seed";

import { DRAFT_TITLE } from "./data";

/* Puts the browser-test database into a known state: empty, migrated, four sample notes and one draft. */

const url = readDatabaseEnv().DATABASE_URL;
const name = new URL(url).pathname.slice(1);
if (!/e2e|test/i.test(name)) {
  throw new Error(`Refusing to wipe the database "${name}": its name must contain "e2e" or "test".`);
}

const { db, pool, migrate } = connect(url);
try {
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`create schema public`);
  await migrate();
  await seedSamples(db, await readSampleFiles(path.join(process.cwd(), "content", "samples")));
  await createNote(db, { title: DRAFT_TITLE });
  console.log(`Prepared the browser-test database "${name}".`);
} finally {
  await pool.end();
}
