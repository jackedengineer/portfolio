import { APP_ROLE } from "./app-role";

/** Runs one statement. Both pg's client and PGlite fit. */
export type Run = (sql: string) => Promise<{ rows: unknown[] }>;

export type CheckResult = { name: string; ok: boolean; detail: string };

/** Postgres's code for "permission denied", which every refused statement must end in. */
const REFUSED = "42501";

const MAY = [
  ["reads rows", ["select count(*) from note"]],
  [
    "writes rows",
    [
      "insert into note (slug, title) values ('app-role-check', 'Role check')",
      "update note set title = 'Role check, changed' where slug = 'app-role-check'",
      "delete from note where slug = 'app-role-check'",
    ],
  ],
] as const;

const MAY_NOT = [
  ["create a table", "create table app_role_check (x int)"],
  ["change a table", "alter table note add column app_role_check int"],
  ["drop a table", "drop table redirect"],
  // Cascade, so that only a lack of rights stops it, not the tables that refer to note.
  ["empty a table", "truncate note cascade"],
  ["add an index", "create index app_role_check on note (title)"],
  ["create a schema", "create schema app_role_check"],
  ["create a role", "create role app_role_check"],
  ["read the migration record", "select count(*) from drizzle.__drizzle_migrations"],
] as const;

/**
 * Whether the connected role can do what the site needs and nothing more. Everything runs in one
 * transaction that is always rolled back, so a role with too many rights still changes nothing.
 * Results name the check and the outcome only: no data, no connection details.
 */
export async function checkAppRole(run: Run): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  await run("begin");
  try {
    const who = (await run("select current_user as name")).rows[0] as { name: string };
    results.push({ name: `connected as ${APP_ROLE}`, ok: who.name === APP_ROLE, detail: who.name === APP_ROLE ? "yes" : "another role" });

    // Set on the role, so it holds on every connection Hyperdrive opens, whatever the client sends.
    const settings = (await run(`select rolconfig from pg_roles where rolname = current_user`)).rows[0] as {
      rolconfig: string[] | null;
    };
    const limited = settings.rolconfig?.includes("statement_timeout=10s") ?? false;
    results.push({ name: "queries stop after 10 seconds", ok: limited, detail: limited ? "yes" : "no limit on the role" });

    const attributes = (
      await run(`
        select array_remove(array[
          case when rolsuper then 'superuser' end, case when rolcreaterole then 'create role' end,
          case when rolcreatedb then 'create database' end, case when rolreplication then 'replication' end,
          case when rolbypassrls then 'bypass row security' end, case when rolinherit then 'inherit' end
        ], null) as held
        from pg_roles where rolname = current_user`)
    ).rows[0] as { held: string[] };
    const plain = attributes.held.length === 0;
    results.push({ name: "holds no special attributes", ok: plain, detail: plain ? "none" : attributes.held.join(", ") });

    for (const [name, statements] of MAY) results.push(await attempt(run, name, statements, true));
    for (const [name, sql] of MAY_NOT) results.push(await attempt(run, `may not ${name}`, [sql], false));
    results.push(await grantsNothing(run));
  } finally {
    await run("rollback");
  }
  return results;
}

async function attempt(run: Run, name: string, statements: readonly string[], allowed: boolean): Promise<CheckResult> {
  await run("savepoint app_role_check");
  try {
    for (const sql of statements) await run(sql);
    await run("release savepoint app_role_check");
    return { name, ok: allowed, detail: "allowed" };
  } catch (error) {
    await run("rollback to savepoint app_role_check");
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "no code";
    return { name, ok: !allowed && code === REFUSED, detail: code === REFUSED ? "refused" : `failed with ${code}` };
  }
}

/*
  A role without the grant option is not refused a GRANT: Postgres warns "no privileges were granted" and
  succeeds. So this looks for the effect, a right on the table that this role handed out.
*/
async function grantsNothing(run: Run): Promise<CheckResult> {
  const name = "may not pass its rights on";
  await run("savepoint app_role_check");
  try {
    await run("grant select on note to public");
  } catch (error) {
    await run("rollback to savepoint app_role_check");
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "no code";
    return { name, ok: code === REFUSED, detail: code === REFUSED ? "refused" : `failed with ${code}` };
  }
  const handedOut = await run(`
    select count(*)::int as n from pg_class c, aclexplode(c.relacl) a
    where c.oid = 'public.note'::regclass and a.grantor = (select oid from pg_roles where rolname = current_user)`);
  await run("rollback to savepoint app_role_check");
  const none = (handedOut.rows[0] as { n: number }).n === 0;
  return { name, ok: none, detail: none ? "nothing granted" : "granted" };
}
