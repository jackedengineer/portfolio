import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { APP_ROLE, appRoleSql } from "./app-role";
import { checkAppRole, type Run } from "./app-role-check";

/*
  PGlite enforces a role's rights after SET ROLE, as Postgres does at login. Settings stored on a role
  apply only at login, which is why the check reads the role's settings rather than the session's.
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

beforeEach(async () => {
  client = new PGlite();
  await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await client.exec(appRoleSql());
});

afterEach(async () => {
  await client.close();
});

describe("checkAppRole", () => {
  it("passes the role the SQL makes, on every check", async () => {
    const results = await asApp(() => checkAppRole(run));
    expect(failed(results)).toEqual([]);
    expect(results.map((result) => result.name)).toEqual([
      "connected as jacked_app",
      "queries stop after 10 seconds",
      "holds no special attributes",
      "reads rows",
      "writes rows",
      "may not create a table",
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

  it("gives the same answer when the SQL is run a second time", async () => {
    await client.exec(appRoleSql());
    expect(failed(await asApp(() => checkAppRole(run)))).toEqual([]);
  });

  it("takes back rights given beyond its own when it is run again", async () => {
    await client.exec(`
      grant all on all tables in schema public to ${APP_ROLE} with grant option;
      grant create on schema public to ${APP_ROLE};
    `);
    await client.exec(appRoleSql());
    expect(failed(await asApp(() => checkAppRole(run)))).toEqual([]);
  });

  it("covers a table a later migration adds", async () => {
    await client.exec("create table later (id int primary key)");
    await asApp(async () => {
      await run("insert into later values (1)");
      expect((await run("select count(*)::int as n from later")).rows).toEqual([{ n: 1 }]);
    });
  });

  it("fails a role that was given too much, and names what it could do", async () => {
    await client.exec(`
      grant all on all tables in schema public to ${APP_ROLE} with grant option;
      grant create on schema public to ${APP_ROLE};
      alter table redirect owner to ${APP_ROLE};
    `);
    expect(failed(await asApp(() => checkAppRole(run)))).toEqual([
      "may not create a table",
      "may not drop a table",
      "may not empty a table",
      "may not pass its rights on",
    ]);
  });

  it("leaves nothing behind, even for a role that could change everything", async () => {
    await client.exec(`
      grant all on all tables in schema public to ${APP_ROLE};
      grant create on schema public to ${APP_ROLE};
      alter table redirect owner to ${APP_ROLE};
    `);
    await asApp(() => checkAppRole(run));
    const tables = await run("select tablename from pg_tables where schemaname = 'public' order by tablename");
    expect(tables.rows.map((row) => (row as { tablename: string }).tablename)).toContain("redirect");
    expect(tables.rows).not.toContainEqual({ tablename: "app_role_check" });
    expect((await run("select count(*)::int as n from note")).rows).toEqual([{ n: 0 }]);
  });

  it("fails a role that holds a special attribute, and names it", async () => {
    await client.exec(`alter role ${APP_ROLE} createdb inherit`);
    const results = await asApp(() => checkAppRole(run));
    expect(failed(results)).toEqual(["holds no special attributes"]);
    expect(results.find((result) => result.name === "holds no special attributes")?.detail).toBe("create database, inherit");
  });

  it("fails a role with no time limit", async () => {
    await client.exec(`alter role ${APP_ROLE} reset statement_timeout`);
    expect(failed(await asApp(() => checkAppRole(run)))).toEqual(["queries stop after 10 seconds"]);
  });

  it("fails when it is connected as another role", async () => {
    expect(failed(await checkAppRole(run))).toContain("connected as jacked_app");
  });
});
