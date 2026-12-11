import path from "node:path";

import { connect } from "@/db/connect";
import { readDatabaseEnv } from "@/server/env";
import { assertSeedAllowed, readSampleFiles, seedSamples } from "@/server/notes/seed";

const url = readDatabaseEnv().DATABASE_URL;
assertSeedAllowed({ env: process.env, url, allowRemote: process.argv.includes("--remote") });

const { db, pool } = connect(url);
try {
  const files = await readSampleFiles(path.join(process.cwd(), "content", "samples"));
  const { created, skipped } = await seedSamples(db, files);
  console.log(`Sample notes: ${created.length} added, ${skipped.length} already there.`);
} finally {
  await pool.end();
}
