import { type NextRequest, NextResponse } from "next/server";

import { getAuth } from "@/server/auth/instance";
import { ownerFromHeaders } from "@/server/auth/owner";
import { OPEN_STUDIO_PATHS, SIGN_IN_PATH } from "@/server/auth/paths";

/*
  A signed-out request for the studio is answered with a real redirect before
  anything renders. The pages and actions still check the session themselves.
  This exists because a page with a prebuilt shell has already answered "200"
  by the time its own check runs, so its redirect can only happen in the
  browser.
  https://nextjs.org/docs/app/api-reference/file-conventions/proxy
*/
export async function proxy(request: NextRequest) {
  if (OPEN_STUDIO_PATHS.has(request.nextUrl.pathname)) return NextResponse.next();
  if (await ownerFromHeaders(getAuth(), request.headers)) return NextResponse.next();
  return NextResponse.redirect(new URL(SIGN_IN_PATH, request.url));
}

export const config = { matcher: ["/studio", "/studio/:path*"] };
