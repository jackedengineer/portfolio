import { makeSignature } from "better-auth/crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { passkey, session, user, verification } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";

import { createAuth } from "./auth";
import { countPasskeys, decideEnrolment } from "./enrolment";
import { ownerFromHeaders } from "./owner";
import { countSignInRows, resetSignIn } from "./reset";
import { testAuthSettings } from "./testing";

describe("resetting sign-in", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(async () => {
    await emptyTables(db);
    await db.insert(user).values({ id: "owner", name: "Owner", email: "owner@localhost" });
    await db.insert(passkey).values({ id: "p1", userId: "owner", publicKey: "k", credentialID: "c1", counter: 0, deviceType: "singleDevice", backedUp: false });
    await db.insert(session).values({ id: "s1", userId: "owner", token: "live-token", expiresAt: new Date(Date.now() + 86_400_000) });
  });

  const enrolment = async () =>
    decideEnrolment({
      configuredToken: testAuthSettings.setupToken,
      givenToken: testAuthSettings.setupToken,
      passkeyCount: await countPasskeys(db),
    });

  it("reports what is there without changing it", async () => {
    expect(await countSignInRows(db)).toEqual({ passkeys: 1, sessions: 1 });
    expect(await enrolment()).toEqual({ allowed: false, reason: "closed" });
  });

  it("reopens enrolment", async () => {
    expect(await resetSignIn(db)).toEqual({ passkeys: 1, sessions: 1 });
    expect(await countSignInRows(db)).toEqual({ passkeys: 0, sessions: 0 });
    expect(await enrolment()).toEqual({ allowed: true });
  });

  it("ends the sessions that were open", async () => {
    const auth = createAuth(db, testAuthSettings);
    const signature = await makeSignature("live-token", testAuthSettings.secret);
    const headers = new Headers({ cookie: `studio.session_token=${encodeURIComponent(`live-token.${signature}`)}` });
    expect(await ownerFromHeaders(auth, headers)).toEqual({ id: "owner" });

    await resetSignIn(db);

    expect(await ownerFromHeaders(auth, headers)).toBeNull();
  });

  it("clears half-finished sign-in attempts", async () => {
    await db.insert(verification).values({ id: "v1", identifier: "challenge", value: "{}", expiresAt: new Date() });
    await resetSignIn(db);
    expect(await db.select().from(verification)).toEqual([]);
  });

  it("is safe to run when there is nothing to remove", async () => {
    await resetSignIn(db);
    expect(await resetSignIn(db)).toEqual({ passkeys: 0, sessions: 0 });
  });
});
