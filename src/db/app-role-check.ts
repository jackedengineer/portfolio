import { APP_ROLE } from "./app-role";

/** Runs one statement. Both pg's client and PGlite fit. */
export type Run = (sql: string) => Promise<{ rows: unknown[] }>;

export type CheckResult = { name: string; ok: boolean; detail: string };

/** Postgres's code for "permission denied", which every refused statement must end in. */
const REFUSED = "42501";

const ROLE = `'${APP_ROLE}'`;

const rowsOf = async <Row>(run: Run, sql: string) => (await run(sql)).rows as Row[];

/**
 * What the role holds, read from the catalog. Any role may run it, the owner included, so it needs no
 * password and changes nothing. Results name the check and what is wrong: names of tables and rights, no data.
 */
export async function checkAppRoleGrants(run: Run): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const check = (name: string, problems: string[], fine: string) =>
    results.push({ name, ok: problems.length === 0, detail: problems.length === 0 ? fine : problems.join("; ") });

  const [role] = await rowsOf<{ held: string[]; config: string[] | null }>(
    run,
    `select array_remove(array[
       case when rolsuper then 'superuser' end, case when rolcreaterole then 'create role' end,
       case when rolcreatedb then 'create database' end, case when rolreplication then 'replication' end,
       case when rolbypassrls then 'bypass row security' end, case when rolinherit then 'inherit' end,
       case when not rolcanlogin then 'no login' end
     ], null) as held, rolconfig as config
     from pg_roles where rolname = ${ROLE}`,
  );
  if (role === undefined) return [{ name: `${APP_ROLE} exists`, ok: false, detail: "no such role" }];

  check("holds no special attributes", role.held, "none");

  // Set on the role, so it holds on every connection Hyperdrive opens, whatever the client sends. A setting
  // for one database outranks it there and is not in rolconfig, so those are read separately.
  const config = role.config ?? [];
  const exact = config.length === 1 && config[0] === "statement_timeout=10s";
  const perDatabase = await rowsOf<{ name: string; config: string[] }>(
    run,
    `select d.datname as name, s.setconfig as config from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
     where s.setrole = (select oid from pg_roles where rolname = ${ROLE}) order by 1`,
  );
  check(
    "its one setting is a 10-second limit on each query",
    [
      ...(exact ? [] : [config.join(", ") || "nothing set"]),
      ...perDatabase.map((setting) => `in ${setting.name}: ${setting.config.join(", ")}`),
    ],
    "statement_timeout=10s",
  );

  // Membership through any chain of roles, which is what SET ROLE and inherited rights go by.
  const memberships = await rowsOf<{ name: string }>(
    run,
    `select rolname as name from pg_roles
     where rolname <> ${ROLE} and pg_has_role((select oid from pg_roles where rolname = ${ROLE}), oid, 'MEMBER')
     order by 1`,
  );
  check("belongs to no other role", memberships.map((membership) => membership.name), "none");

  // Taking a right back leaves what the role made with it, and an owner has every right on what it owns.
  const owned = await rowsOf<{ what: string }>(
    run,
    `with me as (select oid from pg_roles where rolname = ${ROLE})
     select what from (
       select 'database ' || datname as what from pg_database where datdba = (select oid from me)
       union all select 'schema ' || nspname from pg_namespace where nspowner = (select oid from me)
       union all select 'relation ' || relname from pg_class where relowner = (select oid from me)
       union all select 'function ' || proname from pg_proc where proowner = (select oid from me)
       union all select 'type ' || typname from pg_type where typowner = (select oid from me)
     ) owned order by 1`,
  );
  check("owns nothing", owned.map((object) => object.what), "nothing");

  const tables = await rowsOf<{ name: string; missing: string[]; extra: string[] }>(
    run,
    `select c.relname as name,
       array_remove(array[
         case when not has_table_privilege(${ROLE}, c.oid, 'SELECT') then 'select' end,
         case when not has_table_privilege(${ROLE}, c.oid, 'INSERT') then 'insert' end,
         case when not has_table_privilege(${ROLE}, c.oid, 'UPDATE') then 'update' end,
         case when not has_table_privilege(${ROLE}, c.oid, 'DELETE') then 'delete' end
       ], null) as missing,
       array_remove(array[
         case when has_table_privilege(${ROLE}, c.oid, 'TRUNCATE') then 'truncate' end,
         case when has_table_privilege(${ROLE}, c.oid, 'REFERENCES') then 'references' end,
         case when has_table_privilege(${ROLE}, c.oid, 'TRIGGER') then 'trigger' end,
         case when has_table_privilege(${ROLE}, c.oid, 'SELECT WITH GRANT OPTION, INSERT WITH GRANT OPTION,
           UPDATE WITH GRANT OPTION, DELETE WITH GRANT OPTION') then 'grant option' end
       ], null) as extra
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
     order by c.relname`,
  );
  check(
    "has rows, and only rows, on every table",
    tables.flatMap((table) => [
      ...(table.missing.length ? [`${table.name} lacks ${table.missing.join(", ")}`] : []),
      ...(table.extra.length ? [`${table.name} gives ${table.extra.join(", ")}`] : []),
    ]),
    `${tables.length} tables`,
  );

  const sequences = await rowsOf<{ name: string }>(
    run,
    // The case keeps has_sequence_privilege off other relations: Postgres may test conditions in any order.
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and case when c.relkind = 'S' then has_sequence_privilege(${ROLE}, c.oid, 'UPDATE') end`,
  );
  check("may not set a sequence", sequences.map((sequence) => sequence.name), "none it may set");

  const [places] = await rowsOf<{ problems: string[] }>(
    run,
    `select array_remove(array[
       case when not has_schema_privilege(${ROLE}, 'public', 'USAGE') then 'cannot use the public schema' end,
       case when has_schema_privilege(${ROLE}, 'public', 'CREATE') then 'may create in the public schema' end,
       case when not has_database_privilege(${ROLE}, current_database(), 'CONNECT') then 'cannot connect' end,
       case when has_database_privilege(${ROLE}, current_database(), 'CREATE') then 'may create schemas' end,
       case when has_database_privilege(${ROLE}, current_database(), 'TEMPORARY') then 'may create temporary tables' end,
       case when to_regnamespace('drizzle') is not null and has_schema_privilege(${ROLE}, 'drizzle', 'USAGE')
         then 'may reach the migration record' end
     ], null) as problems`,
  );
  check("may connect and use the public schema, and create nothing", places.problems, "as expected");

  // Rights the role gets on tables, sequences and functions created later, from any role's defaults.
  const defaults = await rowsOf<{ given: string }>(
    run,
    `select distinct d.defaclobjtype::text || ':' || a.privilege_type || case when a.is_grantable then '+grant' else '' end as given
     from pg_default_acl d, aclexplode(d.defaclacl) a
     where a.grantee = (select oid from pg_roles where rolname = ${ROLE})
     order by 1`,
  );
  const expected = ["S:SELECT", "S:USAGE", "r:DELETE", "r:INSERT", "r:SELECT", "r:UPDATE"];
  const given = defaults.map((entry) => entry.given);
  check(
    "gets rows, and only rows, on tables made later",
    [
      ...given.filter((entry) => !expected.includes(entry)).map((entry) => `also ${entry}`),
      ...expected.filter((entry) => !given.includes(entry)).map((entry) => `lacks ${entry}`),
    ],
    "as expected",
  );

  // Functions are open to every role unless the owner's defaults say otherwise.
  const [functions] = await rowsOf<{ open: boolean }>(
    run,
    `select not exists (
       select from pg_default_acl d
       where d.defaclrole = (select relowner from pg_class where oid = 'public.note'::regclass)
         and d.defaclnamespace = 0 and d.defaclobjtype = 'f'
         and not exists (select from aclexplode(d.defaclacl) a where a.grantee = 0)
     ) as open`,
  );
  check("may not run functions made later", functions.open ? ["every role may run them"] : [], "as expected");

  return results;
}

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
  ["create a temporary table", "create temporary table app_role_check (x int)"],
  ["change a table", "alter table note add column app_role_check int"],
  ["drop a table", "drop table redirect"],
  // Cascade, so that only a lack of rights stops it, not the tables that refer to note.
  ["empty a table", "truncate note cascade"],
  ["add an index", "create index app_role_check on note (title)"],
  ["create a schema", "create schema app_role_check"],
  ["create a role", "create role app_role_check"],
  ["read the migration record", "select count(*) from drizzle.__drizzle_migrations"],
] as const;
// Becoming another role is not tried here: it depends on the session's login role, which a test cannot
// stand in for, and only membership allows it. The catalog check requires the role to belong to none.

/**
 * What the role can do, tried while connected as it. Everything runs in one transaction that is always
 * rolled back, so a role with too many rights still changes nothing. Results name the check and the outcome
 * only: no data, no connection details.
 */
export async function checkAppRoleBehaviour(run: Run): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  await run("begin");
  try {
    const [who] = await rowsOf<{ name: string }>(run, "select current_user as name");
    const connected = who.name === APP_ROLE;
    results.push({ name: `connected as ${APP_ROLE}`, ok: connected, detail: connected ? "yes" : "another role" });

    for (const [name, statements] of MAY) results.push(await attempt(run, name, statements, true));
    for (const [name, sql] of MAY_NOT) results.push(await attempt(run, `may not ${name}`, [sql], false));
    results.push(await grantsNothing(run));
  } finally {
    await run("rollback");
  }
  return results;
}

/** Tries the statements, then undoes them, so nothing one attempt did carries into the next. */
async function attempt(run: Run, name: string, statements: readonly string[], allowed: boolean): Promise<CheckResult> {
  await run("savepoint app_role_check");
  try {
    for (const sql of statements) await run(sql);
    await run("rollback to savepoint app_role_check");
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
  const [handedOut] = await rowsOf<{ n: number }>(
    run,
    `select count(*)::int as n from pg_class c, aclexplode(c.relacl) a
     where c.oid = 'public.note'::regclass and a.grantor = (select oid from pg_roles where rolname = current_user)`,
  );
  await run("rollback to savepoint app_role_check");
  const none = handedOut.n === 0;
  return { name, ok: none, detail: none ? "nothing granted" : "granted" };
}
