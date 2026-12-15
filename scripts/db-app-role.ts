import { APP_ROLE, appRoleSql, newPassword, scramVerifier } from "@/db/app-role";
import { checkAppRole } from "@/db/app-role-check";
import { connect } from "@/db/connect";
import { databaseTarget } from "@/db/target";
import { readDatabaseEnv } from "@/server/env";

/*
  Creates or updates the site's database role, jacked_app, and its grants (scripts/db-app-role.sql).
  Run it with DATABASE_URL set to the owner role, the one that applies the migrations.

    pnpm db:app-role            the role and its grants; changes nothing the second time
    pnpm db:app-role --check    then gives the role a new password, connects as it, checks what it may
                                and may not do, and forgets the password

  The password is made here and given to Postgres as a SCRAM verifier, so it never reaches the server
  in the clear. It is never printed. Hyperdrive will be the only place that keeps it (task 16).
*/

const ownerUrl = readDatabaseEnv().DATABASE_URL;
const target = databaseTarget(ownerUrl);
const check = process.argv.includes("--check");
const ownerPool = connect(ownerUrl).pool;

let failed = false;
// One connection throughout: the SQL runs in a transaction, and the password is set on the same session.
const owner = await ownerPool.connect();
try {
  const { rows } = await owner.query<{ me: string; tableowner: string | null }>(
    "select current_user as me, (select tableowner from pg_tables where schemaname = 'public' and tablename = 'note') as tableowner",
  );
  const [{ me, tableowner }] = rows;
  if (tableowner === null) throw new Error(`"${target.name}" has no note table yet. Run pnpm db:migrate first.`);
  // Default privileges cover the tables of the role that grants them, so it must be the role that migrates.
  if (me !== tableowner) throw new Error(`Run this as the role that owns the tables (${tableowner}), not ${me}.`);

  await owner.query("begin");
  await owner.query(appRoleSql());
  await owner.query("commit");
  console.log(`${APP_ROLE} and its grants are in place in "${target.name}" on ${target.host}.`);

  if (check) {
    const password = newPassword();
    await owner.query(`alter role ${APP_ROLE} password ${owner.escapeLiteral(scramVerifier(password))}`);

    const appUrl = new URL(ownerUrl);
    appUrl.username = APP_ROLE;
    appUrl.password = password;
    const appPool = connect(appUrl.href).pool;
    const app = await appPool.connect();
    try {
      for (const result of await checkAppRole((sql) => app.query(sql))) {
        console.log(`${result.ok ? "pass" : "FAIL"}  ${result.name} (${result.detail})`);
        failed ||= !result.ok;
      }
    } finally {
      app.release();
      await appPool.end();
    }
    console.log(failed ? `${APP_ROLE} can do more or less than it should.` : `${APP_ROLE} can do what the site needs and nothing more.`);
  }
} catch (error) {
  // pg's messages hold no password, and a connection string is never part of one.
  console.error(error instanceof Error ? error.message : "The role could not be set up");
  failed = true;
} finally {
  owner.release();
  await ownerPool.end();
}
process.exitCode = failed ? 1 : 0;
