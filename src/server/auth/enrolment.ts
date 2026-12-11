import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import { count, eq } from "drizzle-orm";

import type { Database } from "@/db/database";
import { passkey, user } from "@/db/schema";

export type EnrolmentRefusal = "closed" | "not-configured" | "wrong-token";
export type EnrolmentDecision = { allowed: true } | { allowed: false; reason: EnrolmentRefusal };

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compare two tokens in a time that does not depend on how much of the guess was right. */
function sameToken(expected: string, given: string): boolean {
  return timingSafeEqual(digest(expected), digest(given));
}

/**
 * May a passkey be enrolled? Only the first one, and only with the setup token
 * from the environment. Once a passkey exists the answer is no whatever the
 * token, so a leaked token is worthless after the owner has enrolled.
 */
export function decideEnrolment(input: {
  configuredToken: string | undefined;
  givenToken: string | null | undefined;
  passkeyCount: number;
}): EnrolmentDecision {
  if (input.passkeyCount > 0) return { allowed: false, reason: "closed" };
  if (!input.configuredToken) return { allowed: false, reason: "not-configured" };
  if (!input.givenToken || !sameToken(input.configuredToken, input.givenToken)) {
    return { allowed: false, reason: "wrong-token" };
  }
  return { allowed: true };
}

/** What the browser is told. A missing token and a wrong one read the same, so the answer reveals nothing about the setup. */
export const ENROLMENT_MESSAGES: Record<EnrolmentRefusal, string> = {
  closed: "Setup is closed: this site already has its passkey.",
  "not-configured": "That setup token was not accepted.",
  "wrong-token": "That setup token was not accepted.",
};

export async function countPasskeys(db: Database): Promise<number> {
  const [row] = await db.select({ total: count() }).from(passkey);
  return row.total;
}

/**
 * The owner's row in the user table, made the first time it is needed. The
 * email is a label for the row. Nothing is ever sent to it and it cannot be
 * used to sign in.
 */
export async function findOrCreateOwner(db: Database, owner: { email: string; name: string }): Promise<{ id: string }> {
  await db
    .insert(user)
    .values({ id: randomUUID(), name: owner.name, email: owner.email, emailVerified: true })
    .onConflictDoNothing({ target: user.email });
  const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, owner.email));
  return row;
}
