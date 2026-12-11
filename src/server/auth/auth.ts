import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { passkey } from "@better-auth/passkey";
import { APIError } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";

import type { Database } from "@/db/database";
import * as schema from "@/db/schema";

import { countPasskeys, decideEnrolment, ENROLMENT_MESSAGES, findOrCreateOwner } from "./enrolment";

export type AuthSettings = {
  /** Signs session cookies. From BETTER_AUTH_SECRET. */
  secret: string;
  /** Lets the owner enrol the first passkey. From STUDIO_SETUP_TOKEN; unset once enrolled. */
  setupToken: string | undefined;
  /** The site's public address. Passkeys are bound to its host. */
  siteUrl: string;
  siteName: string;
};

export const SESSION_DAYS = 7;

/** Sign-in and enrolment attempts allowed from one address inside the window. */
export const ATTEMPTS_ALLOWED = 10;
export const ATTEMPT_WINDOW_SECONDS = 15 * 60;

const LIMITED_PATHS = [
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/generate-authenticate-options",
  "/passkey/verify-authentication",
];

/*
  Sign-in for the one owner: passkeys only. There is no password, no email
  link and no social sign-in, so none of those endpoints is switched on.
  See docs/decisions/ADR-004-passkey-only-sign-in.md.
  https://www.better-auth.com/docs/plugins/passkey
*/
export function createAuth(db: Database, settings: AuthSettings) {
  const site = new URL(settings.siteUrl);
  return betterAuth({
    appName: settings.siteName,
    baseURL: site.origin,
    basePath: "/api/auth",
    secret: settings.secret,
    trustedOrigins: [site.origin],
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    session: {
      expiresIn: SESSION_DAYS * 86_400,
      updateAge: 86_400,
      // Every request checks the session row, so signing out or resetting takes effect at once.
      cookieCache: { enabled: false },
    },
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
      useSecureCookies: site.protocol === "https:",
    },
    plugins: [
      passkey({
        rpID: site.hostname,
        rpName: settings.siteName,
        origin: site.origin,
        registration: {
          // Nobody is signed in when the first passkey is enrolled, so the setup token stands in for a session.
          requireSession: false,
          resolveUser: async ({ context }) => {
            const decision = decideEnrolment({
              configuredToken: settings.setupToken,
              givenToken: context,
              passkeyCount: await countPasskeys(db),
            });
            if (!decision.allowed) throw new APIError("FORBIDDEN", { message: ENROLMENT_MESSAGES[decision.reason] });

            const owner = await findOrCreateOwner(db, { email: `owner@${site.hostname}`, name: settings.siteName });
            return { id: owner.id, name: settings.siteName, displayName: settings.siteName };
          },
          // Asked again at the last moment, because the token was checked when the enrolment began.
          afterVerification: async () => {
            if ((await countPasskeys(db)) > 0) throw new APIError("FORBIDDEN", { message: ENROLMENT_MESSAGES.closed });
          },
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
