import "server-only";

import { getDb } from "@/db/client";
import { readAuthEnv } from "@/server/env";
import { addresses } from "@/lib/addresses";
import { onWorkers, perRequest } from "@/server/runtime";
import { site } from "@content/site";

import { type Auth, createAuth } from "./auth";

const shared = globalThis as typeof globalThis & { jackedengineerAuth?: Auth };

function build(): Auth {
  const env = readAuthEnv();
  return createAuth(getDb(), {
    secret: env.BETTER_AUTH_SECRET,
    setupToken: env.STUDIO_SETUP_TOKEN,
    studioUrl: addresses.blog,
    siteName: site.name,
    /*
      Cloudflare only appends to an x-forwarded-for the caller sent, so there the caller chooses what comes first.
      cf-connecting-ip is Cloudflare's own header for the caller's address. Its documentation does not say in so
      many words that a caller cannot set it on a request to a Worker, so the live site is checked for that
      (docs/runbook.md, tasks/todo.md task 17).
      https://developers.cloudflare.com/fundamentals/reference/http-headers/
    */
    clientAddressHeader: onWorkers() ? "cf-connecting-ip" : "x-forwarded-for",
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
