import type { Metadata } from "next";
import Link from "next/link";

import { SignInForm } from "@/components/studio/passkey-forms";
import { StudioFrame } from "@/components/studio/studio-frame";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <StudioFrame title="Sign in" narrow>
      <p className="t-lede">The studio is for the site&apos;s owner. Sign in with the passkey you enrolled.</p>
      <SignInForm />
      <p className="text-[15px] text-dim">
        No passkey yet?{" "}
        <Link href="/studio/setup" className="underline underline-offset-4">
          Set one up with the setup token
        </Link>
        .
      </p>
    </StudioFrame>
  );
}
