import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <main className="flex flex-col gap-4 pt-[clamp(40px,5.5vw,84px)] pb-[clamp(48px,6vw,88px)]">
      <h1 className="t-h2">Sign in</h1>
      <p className="t-lede">Passkey sign-in arrives in the next change.</p>
    </main>
  );
}
