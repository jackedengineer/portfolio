import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "./database";

vi.mock("server-only", () => ({}));

/* The request the adapter says is running. Each test sets it, as the adapter would per request. */
const current: { ctx: object; env: { HYPERDRIVE: { connectionString: string } } } = {
  ctx: {},
  env: { HYPERDRIVE: { connectionString: "postgres://app:secret@hyperdrive.local:5432/jacked" } },
};
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => current }));

/* The pool drizzle was given, which the Database type does not expose. */
const poolOf = (db: Database): Pool => Reflect.get(db, "$client");

describe("getDb on Workers", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("gives one request the same client every time it asks", async () => {
    const { getDb } = await import("./client");
    current.ctx = {};
    expect(getDb()).toBe(getDb());
  });

  it("gives two requests two clients", async () => {
    const { getDb } = await import("./client");
    current.ctx = {};
    const first = getDb();
    current.ctx = {};
    expect(getDb()).not.toBe(first);
  });

  it("connects through Hyperdrive, and starts no timer that could outlive the request", async () => {
    const { getDb } = await import("./client");
    current.ctx = {};
    const options = poolOf(getDb()).options;
    expect(options.connectionString).toBe(current.env.HYPERDRIVE.connectionString);
    // 0 turns off the pool's idle timer. The runtime closes the request's connections when it ends.
    expect(options.idleTimeoutMillis).toBe(0);
  });

  it("sends no per-session settings, which Hyperdrive does not support", async () => {
    const { getDb } = await import("./client");
    current.ctx = {};
    const options = poolOf(getDb()).options;
    expect(options.statement_timeout).toBeUndefined();
    expect(options.application_name).toBeUndefined();
    expect(options.query_timeout).toBe(10_000);
  });
});

describe("getDb on Node", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("navigator", { userAgent: "Node.js/22" });
    vi.stubEnv("DATABASE_URL", "postgres://user:password@localhost:5432/portfolio_dev");
    delete (globalThis as { jackedengineerDb?: unknown }).jackedengineerDb;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("keeps one pool for the process, on DATABASE_URL", async () => {
    const { getDb } = await import("./client");
    const db = getDb();
    expect(getDb()).toBe(db);
    expect(poolOf(db).options.connectionString).toBe("postgres://user:password@localhost:5432/portfolio_dev");
    expect(poolOf(db).options.idleTimeoutMillis).toBe(30_000);
  });
});
