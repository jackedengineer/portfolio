import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getAuth } from "./instance";
import { type Owner, ownerFromHeaders } from "./owner";

export const SIGN_IN_PATH = "/studio/sign-in";

/** The signed-in owner of the current request, or null. */
export async function currentOwner(): Promise<Owner | null> {
  return ownerFromHeaders(getAuth(), await headers());
}

/**
 * For studio pages: carry on only for the owner, and send anyone else to
 * sign in. Every studio page calls this itself. The layout's call is not
 * enough, because a layout is not rendered again when moving between pages.
 * https://nextjs.org/docs/app/guides/authentication#layouts-and-auth-checks
 */
export async function requireOwner(): Promise<Owner> {
  const owner = await currentOwner();
  if (!owner) redirect(SIGN_IN_PATH);
  return owner;
}
