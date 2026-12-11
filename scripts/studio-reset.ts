import { connect } from "@/db/connect";
import { databaseTarget } from "@/db/target";
import { countSignInRows, resetSignIn } from "@/server/auth/reset";
import { readDatabaseEnv } from "@/server/env";

/*
  Reopens passkey enrolment after a passkey is lost. It changes nothing unless
  it is told the name of the database it is pointed at, so a DATABASE_URL left
  in the shell cannot send it to the wrong one.
*/

const url = readDatabaseEnv().DATABASE_URL;
const target = databaseTarget(url);
const where = `"${target.name}" on ${target.host}`;
const confirmed = process.argv.find((argument) => argument.startsWith("--yes="))?.slice("--yes=".length);
const { db, pool } = connect(url);

try {
  if (confirmed !== target.name) {
    const { passkeys, sessions } = await countSignInRows(db);
    if (confirmed !== undefined) console.log(`"${confirmed}" is not the database this is pointed at.`);
    console.log(`This would delete ${passkeys} passkey(s) and ${sessions} session(s) in ${where}.`);
    console.log(`Nothing was changed. To do it, run: pnpm studio:reset --yes=${target.name}`);
  } else {
    const { passkeys, sessions } = await resetSignIn(db);
    console.log(`Deleted ${passkeys} passkey(s) and ${sessions} session(s) in ${where}.`);
    console.log("Enrolment is open again at /studio/setup for whoever has STUDIO_SETUP_TOKEN.");
    console.log("If the old token may have been seen by anyone else, set a new one first.");
  }
} finally {
  await pool.end();
}
