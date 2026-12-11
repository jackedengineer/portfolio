import { errorCode, logEvent } from "@/server/log";

import type { Auth } from "./auth";

/** The signed-in owner. There is one, so the id is all anything needs. */
export type Owner = { id: string };

/**
 * Who is behind a request, judged from its headers alone. The session row is
 * read every time, so a session that was signed out, reset or has expired
 * stops working at once.
 */
export async function ownerFromHeaders(auth: Auth, headers: Headers): Promise<Owner | null> {
  let found;
  try {
    found = await auth.api.getSession({ headers });
  } catch (error) {
    /*
      The lookup itself failed, most likely because the database could not be
      reached. The error is not passed on: a failed query's error quotes the
      values it was given, and here that is the session token. A new error is
      thrown in its place, so the request fails as it should, and a broken
      database is never mistaken for "signed out".
    */
    logEvent("auth.session", { outcome: "failed", code: errorCode(error) });
    throw new Error("The session could not be checked.");
  }
  return found ? { id: found.user.id } : null;
}
