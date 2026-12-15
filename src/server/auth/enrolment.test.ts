import { makeSignature } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { passkey, session, user } from "@/db/schema";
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

  const url = (path: string) => `${testAuthSettings.studioUrl}/api/auth${path}`;
  const begin = (settings: typeof testAuthSettings, body: unknown) =>
    createAuth(db, settings).handler(
      new Request(url("/enrolment/begin"), {
        method: "POST",
        headers: { "content-type": "application/json", origin: settings.studioUrl },
        body: JSON.stringify(body),
      }),
    );
  /** The cookie header a browser would send back after this response. */
  const cookiesFrom = (response: Response) =>
    response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
  const startRegistration = (cookie?: string) =>
    createAuth(db, testAuthSettings).handler(
      new Request(url("/passkey/generate-register-options"), {
        headers: { origin: testAuthSettings.studioUrl, ...(cookie ? { cookie } : {}) },
      }),
    );
  const users = async () => (await db.select().from(user)).length;
  const addPasskey = async () => {
    await db.insert(user).values({ id: "owner", name: "Owner", email: "owner@localhost" }).onConflictDoNothing();
    await db.insert(passkey).values({ id: "p1", userId: "owner", publicKey: "k", credentialID: "c1", counter: 0, deviceType: "singleDevice", backedUp: false });
  };

  it("exchanges the right token for a short-lived ticket that only this site's sign-in service receives", async () => {
    const response = await begin(testAuthSettings, { token });
    expect(response.status).toBe(200);
    const [ticket] = response.headers.getSetCookie();
    expect(ticket).toMatch(/^studio\.enrolment=/);
    expect(ticket).toMatch(/HttpOnly/i);
    expect(ticket).toMatch(/SameSite=Strict/i);
    expect(ticket).toMatch(/Max-Age=300/i);
    expect(ticket).toMatch(/Path=\/api\/auth/i);
  });

  it.each([["a wrong token", { token: "not-the-token" }], ["an empty token", { token: "" }], ["no token", {}]])(
    "gives no ticket for %s",
    async (_, body) => {
      const response = await begin(testAuthSettings, body);
      expect(response.ok).toBe(false);
      expect(response.headers.getSetCookie()).toEqual([]);
    },
  );

  it("gives no ticket when no setup token is configured", async () => {
    expect((await begin({ ...testAuthSettings, setupToken: undefined }, { token })).status).toBe(403);
  });

  it("gives no ticket once a passkey exists, even for the right token", async () => {
    await addPasskey();
    const response = await begin(testAuthSettings, { token });
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("closed");
  });

  it("starts an enrolment only for a request that carries the ticket", async () => {
    expect((await startRegistration()).status).toBe(403);
    expect(await users()).toBe(0);

    const ticket = cookiesFrom(await begin(testAuthSettings, { token }));
    const response = await startRegistration(ticket);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ challenge: expect.any(String), rp: { id: "blog.localhost" } });
    expect(await users()).toBe(1);
  });

  it("refuses a forged or expired ticket", async () => {
    expect((await startRegistration("studio.enrolment=9999999999999.forged-signature")).status).toBe(403);

    const ticket = cookiesFrom(await begin(testAuthSettings, { token }));
    vi.useFakeTimers({ now: Date.now() + 301_000, toFake: ["Date"] });
    try {
      expect((await startRegistration(ticket)).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a ticket once a passkey exists", async () => {
    const ticket = cookiesFrom(await begin(testAuthSettings, { token }));
    await addPasskey();
    const response = await startRegistration(ticket);
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("closed");
  });

  it("does not let a signed-in session stand in for the ticket", async () => {
    await addPasskey();
    await db.insert(session).values({ id: "s1", userId: "owner", token: "live", expiresAt: new Date(Date.now() + 86_400_000) });
    const signedIn = `studio.session_token=${encodeURIComponent(`live.${await makeSignature("live", testAuthSettings.secret)}`)}`;

    expect((await startRegistration(signedIn)).status).toBe(403);
    await db.delete(passkey);
    expect((await startRegistration(signedIn)).status).toBe(403);
  });

  it("starting twice leaves one owner", async () => {
    const ticket = cookiesFrom(await begin(testAuthSettings, { token }));
    await startRegistration(ticket);
    await startRegistration(ticket);
    expect(await users()).toBe(1);
  });

  it("never puts the setup token in a response, a cookie or a database row", async () => {
    const wrong = await begin(testAuthSettings, { token: "not-the-token" });
    const right = await begin(testAuthSettings, { token });
    const started = await startRegistration(cookiesFrom(right));
    for (const response of [wrong, right, started]) {
      expect(await response.clone().text()).not.toContain(token);
      expect(JSON.stringify([...response.headers])).not.toContain(token);
    }
    const everything = await db.execute(sql`
      select coalesce(string_agg(t::text, ' '), '') as dump
      from (select to_jsonb(v) from verification v union all select to_jsonb(u) from "user" u union all select to_jsonb(r) from rate_limit r) as rows(t)
    `);
    expect(JSON.stringify(everything)).not.toContain(token);
  });

  it("keeps the database to one passkey per user whatever the code above it does", async () => {
    await addPasskey();
    const second = { id: "p2", userId: "owner", publicKey: "k", credentialID: "c2", counter: 0, deviceType: "singleDevice", backedUp: false };
    await expect(db.insert(passkey).values(second)).rejects.toThrow();
    expect(await db.execute(sql`select count(*)::int as n from passkey`)).toMatchObject({ rows: [{ n: 1 }] });
  });
});
