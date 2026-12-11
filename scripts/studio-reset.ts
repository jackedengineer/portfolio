import { connect } from "@/db/connect";
import { databaseTarget } from "@/db/target";
import { countSignInRows, resetSignIn } from "@/server/auth/reset";
import { readDatabaseEnv } from "@/server/env";

/* Reopens passkey enrolment after a passkey is lost. Changes nothing unless run with --yes. */

const url = readDatabaseEnv().DATABASE_URL;
const target = databaseTarget(url);
const where = `"${target.name}" on ${target.host}`;
const { db, pool } = connect(url);

try {
  if (!process.argv.includes("--yes")) {
    const { passkeys, sessions } = await countSignInRows(db);
    console.log(`This would delete ${passkeys} passkey(s) and ${sessions} session(s) in ${where}.`);
    console.log("Nothing was changed. To do it, run: pnpm studio:reset --yes");
  } else {
    const { passkeys, sessions } = await resetSignIn(db);
    console.log(`Deleted ${passkeys} passkey(s) and ${sessions} session(s) in ${where}.`);
    console.log("Enrolment is open again at /studio/setup for whoever has STUDIO_SETUP_TOKEN.");
  }
} finally {
  await pool.end();
}
