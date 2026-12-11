import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { getAuth } from "./instance";
import { type Owner, ownerFromHeaders } from "./owner";
import { SIGN_IN_PATH } from "./paths";

/** The signed-in owner of the current request, or null. Looked up once per request, however many callers ask. */
export const currentOwner = cache(async (): Promise<Owner | null> => {
  // The request is read first on purpose. While a page is being prebuilt there is no request, so the
  // render stops here and never reaches the sign-in service, which needs a secret the build does not have.
  const requestHeaders = await headers();
  return ownerFromHeaders(getAuth(), requestHeaders);
});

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
