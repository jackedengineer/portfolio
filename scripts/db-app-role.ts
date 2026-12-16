import { parseArgs } from "node:util";

import { APP_ROLE, newPassword, scramVerifier } from "@/db/app-role";
import { applyAppRole } from "@/db/app-role-apply";
import { checkAppRoleBehaviour, type CheckResult } from "@/db/app-role-check";
import { connect } from "@/db/connect";
import { databaseTarget } from "@/db/target";
import { readDatabaseEnv } from "@/server/env";

/*
  Sets up the site's database role, jacked_app, and its grants (scripts/db-app-role.sql), then reads back
  from the catalog what the role holds. Run it with DATABASE_URL set to the owner role, the one that applies
  the migrations. Every deploy does the same after its migrations.

    pnpm db:app-role                  the role and its grants, then the check; safe to run again
    pnpm db:app-role --new-password   also gives the role a new password, connects as it and tries what it
                                      may and may not do

  --new-password replaces the password the site connects with. Until the Hyperdrive step exists (task 16), it
  breaks a live site: the new password is never shown, so nothing else can be given it. Before launch there
  is no live site, so it is safe.

  The password is made here and given to Postgres as a SCRAM verifier, so it never reaches the server in the
  clear and no log of the statement holds it.
*/

const { values } = parseArgs({ options: { "new-password": { type: "boolean", default: false } } });
const ownerUrl = readDatabaseEnv().DATABASE_URL;
const target = databaseTarget(ownerUrl);

let failed = false;
function report(results: CheckResult[]) {
  for (const result of results) {
    console.log(`${result.ok ? "pass" : "FAIL"}  ${result.name} (${result.detail})`);
    failed ||= !result.ok;
  }
}

const { pool: ownerPool } = connect(ownerUrl);
try {
  // One connection throughout: the SQL runs in a transaction, and the password is set on the same session.
  const owner = await ownerPool.connect();
  try {
    report(await applyAppRole((sql) => owner.query(sql)));
    console.log(`${APP_ROLE} and its grants are set in "${target.name}" on ${target.host}.`);

    if (values["new-password"]) {
      const password = newPassword();
      await owner.query(`alter role ${APP_ROLE} password ${owner.escapeLiteral(scramVerifier(password))}`);
      console.log(`${APP_ROLE} has a new password; the old one no longer works.`);

      const appUrl = new URL(ownerUrl);
      appUrl.username = APP_ROLE;
      appUrl.password = password;
      const { pool: appPool } = connect(appUrl.href);
      try {
        const app = await appPool.connect();
        try {
          report(await checkAppRoleBehaviour((sql) => app.query(sql)));
        } finally {
          app.release();
        }
      } finally {
        await appPool.end();
      }
    }
  } finally {
    owner.release();
  }
  console.log(failed ? `${APP_ROLE} can do more or less than it should.` : `${APP_ROLE} can do what the site needs and nothing more.`);
} catch (error) {
  // pg's messages hold no password, and a connection string is never part of one.
  console.error(error instanceof Error ? error.message : "The role could not be set up");
  failed = true;
} finally {
  await ownerPool.end();
}
process.exitCode = failed ? 1 : 0;
