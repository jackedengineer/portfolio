import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { rateLimit } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";

import { ATTEMPTS_ALLOWED, ATTEMPT_WINDOW_SECONDS, createAuth } from "./auth";
import { testAuthSettings } from "./testing";

describe("limits on sign-in and enrolment attempts", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(() => emptyTables(db));

  const auth = createAuth(db, testAuthSettings);
  const attempt = (path: string, ip = "203.0.113.9") =>
    auth.handler(
      new Request(`${testAuthSettings.studioUrl}/api/auth${path}`, {
        headers: { origin: testAuthSettings.studioUrl, "x-forwarded-for": ip },
      }),
    );
  const statuses = async (path: string, times: number, ip?: string) => {
    const seen: number[] = [];
    for (let i = 0; i < times; i += 1) seen.push((await attempt(path, ip)).status);
    return seen;
  };

  const enrol = "/passkey/generate-register-options?context=a-wrong-token";
  const signIn = "/passkey/generate-authenticate-options";

  it("allows ten attempts in fifteen minutes", () => {
    expect([ATTEMPTS_ALLOWED, ATTEMPT_WINDOW_SECONDS]).toEqual([10, 900]);
  });

  it("refuses the eleventh enrolment attempt from one address", async () => {
    const seen = await statuses(enrol, 11);
    expect(seen.slice(0, 10)).toEqual(Array(10).fill(403));
    expect(seen[10]).toBe(429);
  });

  it("refuses the eleventh sign-in attempt from one address", async () => {
    const seen = await statuses(signIn, 11);
    expect(seen.slice(0, 10).every((status) => status !== 429)).toBe(true);
    expect(seen[10]).toBe(429);
  });

  it("counts each address on its own", async () => {
    await statuses(enrol, 11, "203.0.113.9");
    expect((await attempt(enrol, "198.51.100.7")).status).toBe(403);
  });

  it("keeps the count in the database, so it holds across server instances", async () => {
    await statuses(enrol, 10);
    expect(await db.select({ count: rateLimit.count }).from(rateLimit)).toEqual([{ count: 10 }]);

    // A second instance of the service, sharing only the database, refuses the next attempt.
    const another = createAuth(db, testAuthSettings);
    const response = await another.handler(
      new Request(`${testAuthSettings.studioUrl}/api/auth${enrol}`, {
        headers: { origin: testAuthSettings.studioUrl, "x-forwarded-for": "203.0.113.9" },
      }),
    );
    expect(response.status).toBe(429);
  });

  describe("on Cloudflare", () => {
    const onCloudflare = createAuth(db, { ...testAuthSettings, clientAddressHeader: "cf-connecting-ip" });
    const from = (path: string, cloudflareSays: string, callerSays: string) =>
      onCloudflare.handler(
        new Request(`${testAuthSettings.studioUrl}/api/auth${path}`, {
          headers: { origin: testAuthSettings.studioUrl, "cf-connecting-ip": cloudflareSays, "x-forwarded-for": callerSays },
        }),
      );

    it("counts by the address Cloudflare gives, whatever the caller puts in x-forwarded-for", async () => {
      const seen: number[] = [];
      for (let i = 0; i < 11; i += 1) seen.push((await from(enrol, "203.0.113.9", `198.51.100.${i}`)).status);
      expect(seen[10]).toBe(429);
    });

    it("cannot be made to spend someone else's attempts", async () => {
      for (let i = 0; i < 11; i += 1) await from(enrol, "203.0.113.9", "198.51.100.7");
      expect((await from(enrol, "198.51.100.7", "203.0.113.9")).status).toBe(403);
    });
  });

  it("accepts attempts again once the window has passed", async () => {
    await statuses(enrol, 11);
    await db.execute(sql`update rate_limit set last_request = last_request - ${(ATTEMPT_WINDOW_SECONDS + 1) * 1000}`);
    expect((await attempt(enrol)).status).toBe(403);
  });
});
