import type { Metadata } from "next";
import Link from "next/link";

import { SetupForm } from "@/components/studio/passkey-forms";
import { StudioFrame } from "@/components/studio/studio-frame";
import { getDb } from "@/db/client";
import { countPasskeys } from "@/server/auth/enrolment";

export const metadata: Metadata = { title: "Set up" };

// Whether enrolment is open is read from the database on each visit, so this page waits for it.
export const instant = false;

export default async function SetupPage() {
  const closed = (await countPasskeys(getDb())) > 0;

  return (
    <StudioFrame title="Set up your passkey" narrow>
      {closed ? (
        <>
          <p className="t-lede">Setup is closed: this site already has its passkey.</p>
          <p>
            <Link href="/studio/sign-in" className="link">
              Sign in <span aria-hidden="true">→</span>
            </Link>
          </p>
          <p className="text-[15px] text-dim">
            Lost the passkey? Run <code className="font-mono">pnpm studio:reset</code> where the site&apos;s database is
            reachable, then come back here.
          </p>
        </>
      ) : (
        <>
          <p className="t-lede">
            This creates the one passkey that signs you in. You can do this once. After that this page closes.
          </p>
          <SetupForm />
        </>
      )}
    </StudioFrame>
  );
}
