import path from "node:path";

import { sql } from "drizzle-orm";

import { connect } from "@/db/connect";
import { assertDisposableDatabase } from "@/db/target";
import { createNote } from "@/server/notes/notes";
import { readSampleFiles, seedSamples } from "@/server/notes/seed";

import { DRAFT_TITLE } from "./data";

/*
  Puts the browser-test database into a known state: empty, migrated, four
  sample notes and one draft. It reads E2E_DATABASE_URL and nothing else, so a
  DATABASE_URL that happens to be in the shell can never be the one it wipes.
*/

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const target = assertDisposableDatabase(url, { allowRemote: process.env.E2E_ALLOW_REMOTE_DATABASE === "1" });

const { db, pool, migrate } = connect(url);
try {
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`create schema public`);
  await migrate();
  await seedSamples(db, await readSampleFiles(path.join(process.cwd(), "content", "samples")));
  await createNote(db, { title: DRAFT_TITLE });
  console.log(`Prepared the browser-test database "${target.name}".`);
} finally {
  await pool.end();
}
