import type { ReactNode } from "react";

import { FollowSignOut } from "@/components/studio/follow-sign-out";
import { requireOwner } from "@/server/auth/session";

/*
  Pages in here read the session, which is request data, so they are rendered
  per request and may wait for it.
  https://nextjs.org/docs/app/api-reference/file-conventions/route-segment-config/instant#disabling-instant
*/
export const instant = false;

export default async function GuardedLayout({ children }: { children: ReactNode }) {
  await requireOwner();
  return (
    <>
      <FollowSignOut />
      {children}
    </>
  );
}
