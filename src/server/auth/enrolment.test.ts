import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { passkey, user } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";

import { createAuth } from "./auth";
import { decideEnrolment } from "./enrolment";
import { testAuthSettings } from "./testing";

const token = testAuthSettings.setupToken;

describe("decideEnrolment", () => {
  const open = { configuredToken: token, givenToken: token, passkeyCount: 0 };

  it("allows the first passkey with the right token", () => {
    expect(decideEnrolment(open)).toEqual({ allowed: true });
  });

  it.each([null, undefined, "", "wrong", `${token}x`, token?.slice(1), token?.toUpperCase()])(
    "refuses the token %j",
    (givenToken) => {
      expect(decideEnrolment({ ...open, givenToken })).toEqual({ allowed: false, reason: "wrong-token" });
    },
  );

  it("refuses everything when no token is configured, including an empty one", () => {
    expect(decideEnrolment({ ...open, configuredToken: undefined })).toEqual({ allowed: false, reason: "not-configured" });
    expect(decideEnrolment({ configuredToken: undefined, givenToken: undefined, passkeyCount: 0 })).toEqual({
      allowed: false,
      reason: "not-configured",
    });
    expect(decideEnrolment({ configuredToken: "", givenToken: "", passkeyCount: 0 })).toEqual({
      allowed: false,
      reason: "not-configured",
    });
  });

  it("is closed once a passkey exists, even with the right token", () => {
    expect(decideEnrolment({ ...open, passkeyCount: 1 })).toEqual({ allowed: false, reason: "closed" });
  });
});

describe("enrolment through the sign-in service", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(() => emptyTables(db));

  const options = (settings: typeof testAuthSettings, context?: string) => {
    const query = context === undefined ? "" : `?context=${encodeURIComponent(context)}`;
    return createAuth(db, settings).handler(
      new Request(`${settings.siteUrl}/api/auth/passkey/generate-register-options${query}`, {
        headers: { origin: settings.siteUrl },
      }),
    );
  };
  const users = async () => (await db.select().from(user)).length;

  it("starts an enrolment for the right token", async () => {
    const response = await options(testAuthSettings, token);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ challenge: expect.any(String), rp: { id: "localhost" } });
    expect(await users()).toBe(1);
  });

  it.each([["a wrong token", "not-the-token"], ["no token", undefined]])("refuses %s and creates nobody", async (_, context) => {
    const response = await options(testAuthSettings, context);
    expect(response.status).toBe(403);
    expect(await users()).toBe(0);
  });

  it("refuses when no setup token is configured", async () => {
    const response = await options({ ...testAuthSettings, setupToken: undefined }, token);
    expect(response.status).toBe(403);
  });

  it("refuses the right token once a passkey exists", async () => {
    await db.insert(user).values({ id: "owner", name: "Owner", email: "owner@localhost" });
    await db.insert(passkey).values({ id: "p1", userId: "owner", publicKey: "k", credentialID: "c1", counter: 0, deviceType: "singleDevice", backedUp: false });

    const response = await options(testAuthSettings, token);
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("closed");
  });

  it("never repeats the setup token in a response", async () => {
    for (const context of [token, "not-the-token"]) {
      const response = await options(testAuthSettings, context);
      expect(await response.text()).not.toContain(token);
      expect(JSON.stringify([...response.headers])).not.toContain(token);
    }
  });

  it("keeps the database to one passkey per user whatever the code above it does", async () => {
    await db.insert(user).values({ id: "owner", name: "Owner", email: "owner@localhost" });
    const row = { userId: "owner", publicKey: "k", counter: 0, deviceType: "singleDevice", backedUp: false };
    await db.insert(passkey).values({ ...row, id: "p1", credentialID: "c1" });
    await expect(db.insert(passkey).values({ ...row, id: "p2", credentialID: "c2" })).rejects.toThrow();
    expect(await db.execute(sql`select count(*)::int as n from passkey`)).toMatchObject({ rows: [{ n: 1 }] });
  });
});
