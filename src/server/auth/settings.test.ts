import { makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { session, user } from "@/db/schema";
import { createTestDatabase, emptyTables } from "@/db/testing";

import { createAuth, SESSION_DAYS } from "./auth";
import { refuseBeforeSignIn } from "./gate";
import { ownerFromHeaders } from "./owner";
import { testAuthSettings } from "./testing";

/* Settings that guard the studio. Each test here fails if one of them is loosened. */
describe("sign-in settings", async () => {
  const { db, close } = await createTestDatabase();
  afterAll(close);
  beforeEach(() => emptyTables(db));

  const DAY = 86_400_000;

  it("ends a session seven days after sign-in, however often it is used", async () => {
    expect(SESSION_DAYS).toBe(7);
    const auth = createAuth(db, testAuthSettings);
    const expiresAt = new Date(Date.now() + 2 * DAY);
    await db.insert(user).values({ id: "owner", name: "Owner", email: "owner@localhost" });
    await db.insert(session).values({ id: "s1", userId: "owner", token: "tok", expiresAt, createdAt: new Date(Date.now() - 5 * DAY), updatedAt: new Date(Date.now() - 5 * DAY) });
    const cookie = `studio.session_token=${encodeURIComponent(`tok.${await makeSignature("tok", testAuthSettings.secret)}`)}`;

    expect(await ownerFromHeaders(auth, new Headers({ cookie }))).toEqual({ id: "owner" });

    const [row] = await db.select().from(session).where(eq(session.id, "s1"));
    expect(row.expiresAt).toEqual(expiresAt);
  });

  it("issues a seven-day session cookie that scripts cannot read", async () => {
    const context = await createAuth(db, testAuthSettings).$context;
    expect(context.sessionConfig.expiresIn).toBe(7 * 86_400);
    expect(context.authCookies.sessionToken.attributes).toMatchObject({ httpOnly: true, sameSite: "lax" });
    expect(context.options.session?.cookieCache?.enabled).toBe(false);
  });

  it("marks the cookie Secure when the site is served over https", async () => {
    const context = await createAuth(db, { ...testAuthSettings, studioUrl: "https://example.com" }).$context;
    expect(context.authCookies.sessionToken.name).toBe("__Secure-studio.session_token");
    expect(context.authCookies.sessionToken.attributes.secure).toBe(true);
  });

  it("asks the passkey device to verify the person and to hold a discoverable passkey", async () => {
    const auth = createAuth(db, testAuthSettings);
    const begin = await auth.handler(
      new Request(`${testAuthSettings.studioUrl}/api/auth/enrolment/begin`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: testAuthSettings.studioUrl },
        body: JSON.stringify({ token: testAuthSettings.setupToken }),
      }),
    );
    const cookie = begin.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const options = await auth.handler(
      new Request(`${testAuthSettings.studioUrl}/api/auth/passkey/generate-register-options`, { headers: { cookie } }),
    );
    expect(await options.json()).toMatchObject({
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
  });
});

describe("refuseBeforeSignIn", () => {
  const request = (path: string, headers: Record<string, string> = {}) =>
    new Request(`https://example.com/api/auth${path}`, { headers });

  it.each(["/get-session", "/sign-out", "/enrolment/begin", "/passkey/generate-register-options", "/passkey/verify-registration", "/passkey/generate-authenticate-options", "/passkey/verify-authentication"])(
    "lets %s through",
    (path) => {
      expect(refuseBeforeSignIn(request(path))).toBeNull();
      expect(refuseBeforeSignIn(request(`${path}?x=1`, { "sec-fetch-site": "same-origin" }))).toBeNull();
    },
  );

  it.each(["/passkey/delete-passkey", "/passkey/update-passkey", "/passkey/list-user-passkeys", "/update-user", "/sign-up/email", "/sign-in/email", "/revoke-sessions", "/made-up", "/get-session/", "/GET-SESSION", ""])(
    "answers 'not found' for %j, which the studio never calls",
    (path) => {
      expect(refuseBeforeSignIn(request(path))?.status).toBe(404);
    },
  );

  it.each(["cross-site", "same-site"])("refuses a %s request, so another page cannot spend the owner's attempts", (site) => {
    expect(refuseBeforeSignIn(request("/passkey/generate-authenticate-options", { "sec-fetch-site": site }))?.status).toBe(403);
  });
});
