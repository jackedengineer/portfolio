import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { APP_ROLE, appRoleSql } from "./app-role";
import { applyAppRole } from "./app-role-apply";
import { checkAppRoleBehaviour, checkAppRoleGrants, type Run } from "./app-role-check";

/*
  PGlite enforces a role's rights after SET ROLE, as Postgres does at login. It connects as a superuser, which
  here stands in for the owner role that runs the SQL and the catalog check.
*/
let client: PGlite;
const run: Run = (sql) => client.query(sql);

async function asApp<T>(work: () => Promise<T>): Promise<T> {
  await client.exec(`set role ${APP_ROLE}`);
  try {
    return await work();
  } finally {
    await client.exec("reset role");
  }
}

const failed = (results: { name: string; ok: boolean }[]) => results.filter((result) => !result.ok).map((result) => result.name);
const detail = (results: { name: string; detail: string }[], name: string) => results.find((result) => result.name === name)?.detail;

/** Everything the security review gave the role by hand, and more. */
const TOO_MUCH = `
  grant all on all tables in schema public to ${APP_ROLE} with grant option;
  grant create on schema public to ${APP_ROLE};
  alter default privileges grant all on tables to ${APP_ROLE};
  alter default privileges in schema public grant truncate, trigger, references on tables to ${APP_ROLE};
  grant pg_read_all_data to ${APP_ROLE};
  alter role ${APP_ROLE} set work_mem = '1GB';
  do $$ begin execute format('alter role ${APP_ROLE} in database %I set statement_timeout = 0', current_database()); end $$;
  alter role ${APP_ROLE} createdb inherit;
`;

beforeEach(async () => {
  client = new PGlite();
  await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await client.exec(appRoleSql());
});

afterEach(async () => {
  await client.close();
});

describe("checkAppRoleGrants", () => {
  it("passes the role the SQL makes, on every check", async () => {
    const results = await checkAppRoleGrants(run);
    expect(failed(results)).toEqual([]);
    expect(results.map((result) => result.name)).toEqual([
      "holds no special attributes",
      "its one setting is a 10-second limit on each query",
      "belongs to no other role",
      "owns nothing",
      "has rows, and only rows, on every table",
      "may not set a sequence",
      "may connect and use the public schema, and create nothing",
      "gets rows, and only rows, on tables made later",
      "may not run functions made later",
    ]);
  });

  it("gives the same answer run by the role itself, and after the SQL runs again", async () => {
    await client.exec(appRoleSql());
    expect(failed(await asApp(() => checkAppRoleGrants(run)))).toEqual([]);
  });

  it("fails a role that was given too much, and names what", async () => {
    await client.exec(TOO_MUCH);
    const results = await checkAppRoleGrants(run);
    expect(failed(results)).toEqual([
      "holds no special attributes",
      "its one setting is a 10-second limit on each query",
      "belongs to no other role",
      "has rows, and only rows, on every table",
      "may connect and use the public schema, and create nothing",
      "gets rows, and only rows, on tables made later",
    ]);
    expect(detail(results, "holds no special attributes")).toBe("create database; inherit");
    expect(detail(results, "its one setting is a 10-second limit on each query")).toBe(
      "statement_timeout=10s, work_mem=1GB; in postgres: statement_timeout=0",
    );
    expect(detail(results, "belongs to no other role")).toBe("pg_read_all_data");
    expect(detail(results, "has rows, and only rows, on every table")).toContain("note gives truncate, references, trigger, grant option");
    expect(detail(results, "gets rows, and only rows, on tables made later")).toContain("also r:TRUNCATE");
  });

  it("takes back everything given beyond its own when the SQL runs again", async () => {
    await client.exec(TOO_MUCH);
    await client.exec(appRoleSql());
    expect(failed(await checkAppRoleGrants(run))).toEqual([]);
    // And a table made afterwards gives rows only.
    await client.exec("create table later (id int primary key)");
    expect(failed(await checkAppRoleGrants(run))).toEqual([]);
  });

  it("counts a membership through another role", async () => {
    await client.exec(`create role middle; grant pg_read_all_data to middle; grant middle to ${APP_ROLE}`);
    expect(detail(await checkAppRoleGrants(run), "belongs to no other role")).toBe("middle; pg_read_all_data");
  });

  it("fails a role that owns something, which a second run cannot take back", async () => {
    await client.exec(`create schema extra authorization ${APP_ROLE}; create table extra.kept (id int); alter table extra.kept owner to ${APP_ROLE}`);
    await client.exec(appRoleSql());
    const results = await checkAppRoleGrants(run);
    expect(failed(results)).toEqual(["owns nothing"]);
    expect(detail(results, "owns nothing")).toContain("schema extra");
    expect(detail(results, "owns nothing")).toContain("relation kept");
  });

  it("fails while every role may still make temporary tables or run new functions", async () => {
    await client.exec(`
      do $$ begin execute format('grant temporary on database %I to public', current_database()); end $$;
      alter default privileges grant execute on functions to public;
    `);
    expect(failed(await checkAppRoleGrants(run))).toEqual([
      "may connect and use the public schema, and create nothing",
      "may not run functions made later",
    ]);
  });

  it("fails when the role is missing", async () => {
    await client.exec(`drop owned by ${APP_ROLE}; drop role ${APP_ROLE}`);
    expect(await checkAppRoleGrants(run)).toEqual([{ name: "jacked_app exists", ok: false, detail: "no such role" }]);
  });
});

describe("checkAppRoleBehaviour", () => {
  it("passes the role the SQL makes, on every check", async () => {
    const results = await asApp(() => checkAppRoleBehaviour(run));
    expect(failed(results)).toEqual([]);
    expect(results.map((result) => result.name)).toEqual([
      "connected as jacked_app",
      "reads rows",
      "writes rows",
      "may not create a table",
      "may not create a temporary table",
      "may not change a table",
      "may not drop a table",
      "may not empty a table",
      "may not add an index",
      "may not create a schema",
      "may not create a role",
      "may not read the migration record",
      "may not pass its rights on",
    ]);
  });

  it("fails a role that was given too much, and names what it could do", async () => {
    await client.exec(`
      grant all on all tables in schema public to ${APP_ROLE} with grant option;
      grant create on schema public to ${APP_ROLE};
      alter table redirect owner to ${APP_ROLE};
    `);
    expect(failed(await asApp(() => checkAppRoleBehaviour(run)))).toEqual([
      "may not create a table",
      "may not drop a table",
      "may not empty a table",
      "may not pass its rights on",
    ]);
  });

  it("leaves nothing behind, even for a role that could change everything", async () => {
    await client.exec(`
      grant all on all tables in schema public to ${APP_ROLE} with grant option;
      grant create on schema public to ${APP_ROLE};
      alter table redirect owner to ${APP_ROLE};
    `);
    await asApp(() => checkAppRoleBehaviour(run));
    const tables = await run("select tablename from pg_tables where schemaname = 'public' order by tablename");
    expect(tables.rows.map((row) => (row as { tablename: string }).tablename)).toContain("redirect");
    expect(tables.rows).not.toContainEqual({ tablename: "app_role_check" });
    expect((await run("select count(*)::int as n from note")).rows).toEqual([{ n: 0 }]);
  });

  it("fails when it is connected as another role", async () => {
    expect(failed(await checkAppRoleBehaviour(run))).toContain("connected as jacked_app");
  });
});

/** Like pg's client, which takes several statements in one query; PGlite's query takes one, its exec several. */
const runMany = (db: PGlite): Run => async (sql) => ({ rows: (await db.exec(sql)).at(-1)?.rows ?? [] });

describe("applyAppRole", () => {
  it("takes back what the role was given and reports a clean check, run by the owner of the tables", async () => {
    await client.exec(TOO_MUCH);
    expect(failed(await applyAppRole(runMany(client)))).toEqual([]);
  });

  it("refuses a database with no tables yet, and creates nothing", async () => {
    const empty = new PGlite();
    try {
      await expect(applyAppRole(runMany(empty))).rejects.toThrow("no note table yet");
      expect((await empty.query(`select from pg_roles where rolname = '${APP_ROLE}'`)).rows).toEqual([]);
    } finally {
      await empty.close();
    }
  });

  it("refuses a role that does not own the tables", async () => {
    await client.exec("create role someone_else; set role someone_else");
    await expect(applyAppRole(runMany(client))).rejects.toThrow("Run this as the role that owns the tables (postgres), not someone_else");
  });

  it("stops when a membership given by someone else is still there, which Postgres only warns about", async () => {
    // Both admins may manage pg_read_all_data, but REVOKE takes back only the grants recorded under the owner.
    await client.exec(`
      create role other_admin;
      create role weak_owner createrole;
      grant pg_read_all_data to other_admin, weak_owner with admin option;
      grant pg_read_all_data to ${APP_ROLE} granted by other_admin;
      grant ${APP_ROLE} to weak_owner with admin option;
      alter table note owner to weak_owner;
      alter role ${APP_ROLE} inherit;
      set role weak_owner;
    `);
    await expect(applyAppRole(runMany(client))).rejects.toThrow("still belongs to another role");
    await client.exec("reset role");
    expect((await client.query(`select rolinherit from pg_roles where rolname = '${APP_ROLE}'`)).rows).toEqual([{ rolinherit: true }]);
  });

  it("keeps nothing of a run that fails part way, and leaves no transaction open", async () => {
    // An owner that may manage the role but not take back a membership someone else gave it: the SQL switches
    // inherit off, then stops at that membership.
    await client.exec(`
      alter role ${APP_ROLE} inherit;
      grant pg_read_all_data to ${APP_ROLE};
      create role weak_owner createrole;
      grant ${APP_ROLE} to weak_owner with admin option;
      alter table note owner to weak_owner;
      set role weak_owner;
    `);
    await expect(applyAppRole(runMany(client))).rejects.toThrow();
    // Postgres refuses a savepoint outside a transaction, and a transaction left open would answer otherwise.
    await expect(client.query("savepoint probe")).rejects.toThrow("SAVEPOINT can only be used in transaction blocks");
    await client.exec("reset role");
    expect((await client.query(`select rolinherit from pg_roles where rolname = '${APP_ROLE}'`)).rows).toEqual([{ rolinherit: true }]);
  });
});
