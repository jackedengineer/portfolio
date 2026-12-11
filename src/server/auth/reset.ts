import { count } from "drizzle-orm";

import type { Database } from "@/db/database";
import { passkey, session, verification } from "@/db/schema";

export type SignInRows = { passkeys: number; sessions: number };

export async function countSignInRows(db: Database): Promise<SignInRows> {
  const [[passkeys], [sessions]] = await Promise.all([
    db.select({ total: count() }).from(passkey),
    db.select({ total: count() }).from(session),
  ]);
  return { passkeys: passkeys.total, sessions: sessions.total };
}

/**
 * Delete every passkey and every session, and say how many of each went.
 * With no passkey left, enrolment is open again to whoever holds the setup
 * token. Sessions go too, so nobody stays signed in on the strength of a
 * passkey that no longer exists.
 */
export async function resetSignIn(db: Database): Promise<SignInRows> {
  return db.transaction(async (tx) => {
    const sessions = await tx.delete(session).returning({ id: session.id });
    const passkeys = await tx.delete(passkey).returning({ id: passkey.id });
    // Half-finished sign-in and enrolment attempts. Nothing in them should outlive a reset.
    await tx.delete(verification);
    return { passkeys: passkeys.length, sessions: sessions.length };
  });
}
