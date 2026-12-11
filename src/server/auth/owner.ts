import type { Auth } from "./auth";

/** The signed-in owner. There is one, so the id is all anything needs. */
export type Owner = { id: string };

/**
 * Who is behind a request, judged from its headers alone. The session row is
 * read every time, so a session that was signed out, reset or has expired
 * stops working at once.
 */
export async function ownerFromHeaders(auth: Auth, headers: Headers): Promise<Owner | null> {
  const found = await auth.api.getSession({ headers });
  return found ? { id: found.user.id } : null;
}
