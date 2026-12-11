import path from "node:path";

import { connect } from "@/db/connect";
import { readDatabaseEnv } from "@/server/env";
import { assertSeedAllowed, readSampleFiles, seedSamples } from "@/server/notes/seed";

assertSeedAllowed(process.env);

const { db, pool } = connect(readDatabaseEnv().DATABASE_URL);
try {
  const files = await readSampleFiles(path.join(process.cwd(), "content", "samples"));
  const { created, skipped } = await seedSamples(db, files);
  console.log(`Sample notes: ${created.length} added, ${skipped.length} already there.`);
} finally {
  await pool.end();
}
