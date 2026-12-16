import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createTestDatabase, emptyTables } from "@/db/testing";

import { createAuth } from "./auth";
import { testAuthSettings } from "./testing";

describe("sign-in wiring", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(() => emptyTables(db));

  const auth = createAuth(db, testAuthSettings);
  const get = (path: string) => auth.handler(new Request(`${testAuthSettings.studioUrl}/api/auth${path}`));

  it("has the tables the sign-in library needs", async () => {
    const result = await db.execute(sql`select tablename from pg_tables where schemaname = 'public' order by tablename`);
    expect(result).toMatchObject({
      rows: expect.arrayContaining(
        ["account", "passkey", "rate_limit", "session", "user", "verification"].map((tablename) => ({ tablename })),
      ),
    });
  });

  it("answers that nobody is signed in when there is no session cookie", async () => {
    const response = await get("/get-session");
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it("ignores a session cookie it did not issue", async () => {
    const response = await auth.handler(
      new Request(`${testAuthSettings.studioUrl}/api/auth/get-session`, {
        headers: { cookie: "studio.session_token=forged.signature" },
      }),
    );
    expect(await response.json()).toBeNull();
  });

  it("offers no way to sign up with an email and a password", async () => {
    const response = await auth.handler(
      new Request(`${testAuthSettings.studioUrl}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: testAuthSettings.studioUrl },
        body: JSON.stringify({ email: "intruder@example.com", password: "correct horse battery staple", name: "Intruder" }),
      }),
    );
    expect(response.ok).toBe(false);
    expect(await db.execute(sql`select count(*)::int as users from "user"`)).toMatchObject({ rows: [{ users: 0 }] });
  });
});
