import type { ReactNode } from "react";

import { FollowSignOut } from "@/components/studio/follow-sign-out";
import { requireOwner } from "@/server/auth/session";

// Pages in here read the session, which is request data, so they are drawn for each request.
export const dynamic = "force-dynamic";

export default async function GuardedLayout({ children }: { children: ReactNode }) {
  await requireOwner();
  return (
    <>
      <FollowSignOut />
      {children}
    </>
  );
}
