import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth/minimal";

import type { Database } from "@/db/database";
import * as schema from "@/db/schema";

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
    advanced: {
      cookiePrefix: "studio",
      useSecureCookies: site.protocol === "https:",
    },
    plugins: [passkey({ rpID: site.hostname, rpName: settings.siteName, origin: site.origin })],
  });
}

export type Auth = ReturnType<typeof createAuth>;
