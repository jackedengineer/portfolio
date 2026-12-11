"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { authClient } from "./auth-client";

type Attempt = { kind: "idle" } | { kind: "waiting" } | { kind: "failed"; message: string };

/** What to say when the browser's passkey prompt was dismissed, timed out, or found no passkey. */
const NO_PASSKEY_USED = "No passkey was used. The prompt was closed or it timed out. Try again.";

/** The server's own words when it refused, and a plain sentence for everything else. */
function failure(error: { message?: string; status: number }): Attempt {
  if (error.status === 429) return { kind: "failed", message: "Too many attempts. Wait 15 minutes, then try again." };
  const refused = error.status === 401 || error.status === 403;
  return { kind: "failed", message: refused && error.message ? error.message : NO_PASSKEY_USED };
}

function Problem({ attempt }: { attempt: Attempt }) {
  return (
    <p role="alert" className="notice-error min-h-6">
      {attempt.kind === "failed" ? attempt.message : ""}
    </p>
  );
}

export function SignInForm() {
  const router = useRouter();
  const [attempt, setAttempt] = useState<Attempt>({ kind: "idle" });

  async function signIn() {
    setAttempt({ kind: "waiting" });
    const result = await authClient.signIn.passkey();
    if (result.error) return setAttempt(failure(result.error));
    router.replace("/studio");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <button type="button" className="btn" onClick={signIn} disabled={attempt.kind === "waiting"}>
        {attempt.kind === "waiting" ? "Waiting for your passkey…" : "Sign in with a passkey"}
      </button>
      <Problem attempt={attempt} />
    </div>
  );
}

export function SetupForm() {
  const router = useRouter();
  const [attempt, setAttempt] = useState<Attempt>({ kind: "idle" });

  async function enrol(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = new FormData(event.currentTarget).get("token");
    if (typeof token !== "string" || token.trim() === "") {
      return setAttempt({ kind: "failed", message: "Enter the setup token first." });
    }
    setAttempt({ kind: "waiting" });
    const result = await authClient.passkey.addPasskey({ context: token.trim(), createSession: true, name: "Studio" });
    if (result.error) return setAttempt(failure(result.error));
    router.replace("/studio");
    router.refresh();
  }

  return (
    <form onSubmit={enrol} className="flex flex-col gap-4" noValidate>
      <div className="field">
        <label htmlFor="setup-token">Setup token</label>
        <input
          id="setup-token"
          name="token"
          type="password"
          className="input"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="setup-token-help"
          required
        />
        <p id="setup-token-help" className="text-[15px] text-dim">
          The value of STUDIO_SETUP_TOKEN in the site&apos;s environment.
        </p>
      </div>
      <button type="submit" className="btn" disabled={attempt.kind === "waiting"}>
        {attempt.kind === "waiting" ? "Waiting for your passkey…" : "Create my passkey"}
      </button>
      <Problem attempt={attempt} />
    </form>
  );
}

export function SignOutButton() {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  async function signOut() {
    setLeaving(true);
    await authClient.signOut();
    router.replace("/studio/sign-in");
    router.refresh();
  }

  return (
    <button type="button" className="link cursor-pointer" onClick={signOut} disabled={leaving}>
      {leaving ? "Signing out…" : "Sign out"}
    </button>
  );
}
