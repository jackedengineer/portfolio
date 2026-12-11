import { makeSignature } from "better-auth/crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { session, user } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";

import { createAuth } from "./auth";
import { ownerFromHeaders } from "./owner";
import { testAuthSettings } from "./testing";

describe("ownerFromHeaders", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(() => emptyTables(db));

  const auth = createAuth(db, testAuthSettings);
  const DAY = 86_400_000;

  /** A session row for the owner, and the cookie header a browser holding it would send. */
  async function sessionCookie(options: { expiresAt: Date; secret?: string; token?: string }) {
    const token = options.token ?? "session-token-for-tests";
    await db.insert(user).values({ id: "owner", name: "Owner", email: "owner@localhost" }).onConflictDoNothing();
    await db.insert(session).values({ id: "s1", userId: "owner", token, expiresAt: options.expiresAt });
    const signature = await makeSignature(token, options.secret ?? testAuthSettings.secret);
    return new Headers({ cookie: `studio.session_token=${encodeURIComponent(`${token}.${signature}`)}` });
  }

  it("finds the owner behind a live session", async () => {
    const headers = await sessionCookie({ expiresAt: new Date(Date.now() + DAY) });
    expect(await ownerFromHeaders(auth, headers)).toEqual({ id: "owner" });
  });

  it("finds nobody without a cookie", async () => {
    expect(await ownerFromHeaders(auth, new Headers())).toBeNull();
  });

  it("finds nobody behind an expired session", async () => {
    const headers = await sessionCookie({ expiresAt: new Date(Date.now() - DAY) });
    expect(await ownerFromHeaders(auth, headers)).toBeNull();
  });

  it("finds nobody behind a cookie signed with another secret", async () => {
    const headers = await sessionCookie({ expiresAt: new Date(Date.now() + DAY), secret: "x".repeat(40) });
    expect(await ownerFromHeaders(auth, headers)).toBeNull();
  });

  it("finds nobody behind a well-signed cookie whose session row is gone", async () => {
    const headers = await sessionCookie({ expiresAt: new Date(Date.now() + DAY) });
    await db.delete(session);
    expect(await ownerFromHeaders(auth, headers)).toBeNull();
  });
});
