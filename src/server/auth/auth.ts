import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth/minimal";

import type { Database } from "@/db/database";
import * as schema from "@/db/schema";
import { logEvent } from "@/server/log";

import { findOrCreateOwner } from "./enrolment";
import { enrolmentPlugin } from "./enrolment-plugin";

export type AuthSettings = {
  /** Signs session cookies. From BETTER_AUTH_SECRET. */
  secret: string;
  /** Lets the owner enrol the first passkey. From STUDIO_SETUP_TOKEN; unset once enrolled. */
  setupToken: string | undefined;
  /**
   * The studio's origin: the blog's address. The service trusts requests from it alone, the passkey is bound
   * to its host, and the session cookie is kept for that host only (it is set with no Domain).
   */
  studioUrl: string;
  siteName: string;
  /**
   * The one request header that holds the caller's address, for the rate limits. It must be one the host sets
   * and a caller cannot: `cf-connecting-ip` on Workers (src/server/auth/instance.ts). Under Node it is
   * `x-forwarded-for`.
   */
  clientAddressHeader: "cf-connecting-ip" | "x-forwarded-for";
};

export const SESSION_DAYS = 7;

/** Sign-in and enrolment attempts allowed from one address inside the window. */
export const ATTEMPTS_ALLOWED = 10;
export const ATTEMPT_WINDOW_SECONDS = 15 * 60;

const LIMITED_PATHS = [
  "/enrolment/begin",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/generate-authenticate-options",
  "/passkey/verify-authentication",
];

/**
 * What the sign-in library has to say, cut down to what is safe to keep. It
 * logs the errors it catches, and the error of a failed query quotes the
 * values the query was given: a session token, when the query was a session
 * lookup. So its arguments are never logged, and its message only when it is
 * plainly one of its fixed sentences: one line, with nothing in it long enough
 * to be a token.
 */
function logLibrary(level: string, message: string): void {
  const fixed = message.length <= 160 && !/[\r\n]/.test(message) && !/[A-Za-z0-9_-]{20,}/.test(message);
  logEvent("auth.library", { level, said: fixed ? message : null });
}

/*
  Sign-in for the one owner: passkeys only. There is no password, no email
  link and no social sign-in, so none of those endpoints is switched on.
  See docs/decisions/ADR-004-passkey-only-sign-in.md.
  https://www.better-auth.com/docs/plugins/passkey
*/
export function createAuth(db: Database, settings: AuthSettings) {
  const studio = new URL(settings.studioUrl);
  const secure = studio.protocol === "https:";
  return betterAuth({
    appName: settings.siteName,
    baseURL: studio.origin,
    basePath: "/api/auth",
    secret: settings.secret,
    trustedOrigins: [studio.origin],
    logger: { disableColors: true, log: logLibrary },
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    session: {
      expiresIn: SESSION_DAYS * 86_400,
      // A session ends seven days after sign-in and is never extended by being used,
      // so a copied cookie cannot be kept alive.
      disableSessionRefresh: true,
      // Every request checks the session row, so signing out or resetting takes effect at once.
      cookieCache: { enabled: false },
    },
    // Managing passkeys and the owner's record from the browser is not part of this version.
    // The route in front of this service refuses these too; this is the second lock.
    disabledPaths: ["/passkey/delete-passkey", "/passkey/update-passkey", "/passkey/list-user-passkeys", "/update-user", "/delete-user"],
    // Counted in the database: a counter in memory resets with every serverless instance and limits nothing.
    // https://www.better-auth.com/docs/concepts/rate-limit
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: Object.fromEntries(
        LIMITED_PATHS.map((path) => [path, { window: ATTEMPT_WINDOW_SECONDS, max: ATTEMPTS_ALLOWED }]),
      ),
    },
    advanced: {
      cookiePrefix: "studio",
      useSecureCookies: secure,
      // https://www.better-auth.com/docs/concepts/rate-limit#connecting-ip-address
      ipAddress: { ipAddressHeaders: [settings.clientAddressHeader] },
    },
    plugins: [
      enrolmentPlugin({ db, setupToken: settings.setupToken, secure }),
      passkey({
        rpID: studio.hostname,
        rpName: settings.siteName,
        origin: studio.origin,
        // The device must hold the passkey itself and must check who is using it (fingerprint, face or PIN).
        // Without the first, a passkey could be enrolled that can never sign in, with enrolment then closed.
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        registration: {
          // Nobody is signed in when the first passkey is enrolled. What stands in for a session is the
          // ticket checked by the enrolment plugin, which runs before this.
          requireSession: false,
          resolveUser: async () => {
            const owner = await findOrCreateOwner(db, { email: `owner@${studio.hostname}`, name: settings.siteName });
            return { id: owner.id, name: settings.siteName, displayName: settings.siteName };
          },
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
