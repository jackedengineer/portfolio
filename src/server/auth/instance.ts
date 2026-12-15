import "server-only";

import { getDb } from "@/db/client";
import { readAuthEnv } from "@/server/env";
import { onWorkers, perRequest } from "@/server/runtime";
import { site } from "@content/site";

import { type Auth, createAuth } from "./auth";

const shared = globalThis as typeof globalThis & { jackedengineerAuth?: Auth };

function build(): Auth {
  const env = readAuthEnv();
  return createAuth(getDb(), {
    secret: env.BETTER_AUTH_SECRET,
    setupToken: env.STUDIO_SETUP_TOKEN,
    siteUrl: site.url,
    siteName: site.name,
  });
}

/* On Workers the service holds that request's database handle, so it is built per request too. */
const requestAuth = perRequest(build);

/** The app's sign-in service. Built on first use, so a build that never signs anyone in needs no secret. */
export function getAuth(): Auth {
  if (onWorkers()) return requestAuth();
  shared.jackedengineerAuth ??= build();
  return shared.jackedengineerAuth;
}
