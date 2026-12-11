import "server-only";

import { getDb } from "@/db/client";
import { readAuthEnv } from "@/server/env";
import { site } from "@content/site";

import { type Auth, createAuth } from "./auth";

const shared = globalThis as typeof globalThis & { jackedengineerAuth?: Auth };

/** The app's sign-in service. Built on first use, so a build that never signs anyone in needs no secret. */
export function getAuth(): Auth {
  if (!shared.jackedengineerAuth) {
    const env = readAuthEnv();
    shared.jackedengineerAuth = createAuth(getDb(), {
      secret: env.BETTER_AUTH_SECRET,
      setupToken: env.STUDIO_SETUP_TOKEN,
      siteUrl: site.url,
      siteName: site.name,
    });
  }
  return shared.jackedengineerAuth;
}
