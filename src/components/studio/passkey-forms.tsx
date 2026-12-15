"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { authClient } from "./auth-client";
import { tellOtherTabsSignedOut } from "./session-signal";

type Attempt = { kind: "idle" } | { kind: "waiting" } | { kind: "failed"; message: string };
type Failure = { message?: string; status: number; code?: string };

const SAID = {
  noPasskey: "No passkey was used. The prompt was closed or it timed out. Try again.",
  notAccepted: "That passkey was not accepted. Try again with the passkey you set up.",
  tooMany: "Too many attempts. Wait 15 minutes, then try again.",
  server: "The site could not finish that. Try again in a moment.",
  unreachable: "The site could not be reached. Check the connection and try again.",
};

/**
 * One plain sentence for each way an attempt can fail. A refusal of the setup
 * token (403) keeps the server's words, which this site wrote. A refused
 * passkey (401) does not: those words are the sign-in library's.
 */
function describe(error: Failure): string {
  if (error.status === 429) return SAID.tooMany;
  if (error.status >= 500) return SAID.server;
  if (error.status === 403 && error.message) return error.message;
  if (error.status === 401) return SAID.notAccepted;
  // The browser's own prompt was dismissed or timed out, or the device refused.
  if (error.code !== undefined && error.code !== "UNKNOWN_ERROR") return SAID.noPasskey;
  return SAID.notAccepted;
}

/** Run one attempt. Whatever happens, the form ends up idle or showing a message: never stuck on "Waiting". */
async function attemptTo(action: () => Promise<Failure | null>): Promise<Attempt> {
  try {
    const error = await action();
    return error ? { kind: "failed", message: describe(error) } : { kind: "idle" };
  } catch {
    return { kind: "failed", message: SAID.unreachable };
  }
}

function Problem({ id, attempt }: { id: string; attempt: Attempt }) {
  return (
    <p id={id} role="alert" className="notice-error min-h-6">
      {attempt.kind === "failed" ? attempt.message : ""}
    </p>
  );
}

function useAttempt(onSuccess: () => void) {
  const [attempt, setAttempt] = useState<Attempt>({ kind: "idle" });
  const waiting = attempt.kind === "waiting";

  async function run(action: () => Promise<Failure | null>) {
    // A second click while the first is in flight does nothing. The button stays focusable, so focus is not lost.
    if (waiting) return;
    setAttempt({ kind: "waiting" });
    const result = await attemptTo(action);
    setAttempt(result);
    if (result.kind === "idle") onSuccess();
  }

  return { attempt, waiting, run, fail: (message: string) => setAttempt({ kind: "failed", message }) };
}

function useGoTo(path: string) {
  const router = useRouter();
  return () => {
    router.replace(path);
    router.refresh();
  };
}

export function SignInForm() {
  const { attempt, waiting, run } = useAttempt(useGoTo("/studio"));

  return (
    <div className="flex flex-col gap-4">
      <button
        type="button"
        className="btn"
        aria-disabled={waiting}
        aria-describedby="sign-in-problem"
        onClick={() => run(async () => (await authClient.signIn.passkey()).error)}
      >
        {waiting ? "Waiting for your passkey…" : "Sign in with a passkey"}
      </button>
      <Problem id="sign-in-problem" attempt={attempt} />
    </div>
  );
}

/** Hand the setup token to the server once, in the request body. In return the browser gets a short-lived ticket. */
async function presentToken(token: string): Promise<Failure | null> {
  const response = await fetch("/api/auth/enrolment/begin", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (response.ok) return null;
  const body: unknown = await response.json().catch(() => null);
  const message = typeof body === "object" && body !== null && "message" in body ? String(body.message) : undefined;
  return { status: response.status, message };
}

export function SetupForm() {
  const { attempt, waiting, run, fail } = useAttempt(useGoTo("/studio"));

  function enrol(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = new FormData(event.currentTarget).get("token");
    if (typeof token !== "string" || token.trim() === "") return fail("Enter the setup token first.");
    void run(async () => {
      const refused = await presentToken(token.trim());
      if (refused) return refused;
      return (await authClient.passkey.addPasskey({ createSession: true, name: "Studio" })).error;
    });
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
          aria-describedby="setup-token-help setup-problem"
          aria-invalid={attempt.kind === "failed"}
          required
        />
        <p id="setup-token-help" className="text-[15px] text-dim">
          The long secret chosen when the site was installed (its setting named STUDIO_SETUP_TOKEN). Paste it here.
        </p>
      </div>
      <button type="submit" className="btn" aria-disabled={waiting}>
        {waiting ? "Waiting for your passkey…" : "Create my passkey"}
      </button>
      <Problem id="setup-problem" attempt={attempt} />
    </form>
  );
}

export function SignOutButton() {
  /*
    Leave only when the server confirms the session is over. Otherwise stay, and say so.

    Leaving is a fresh load of this page, which the page's own check of the
    session answers with a redirect to the sign-in page. Moving there inside the running page would
    not do: the framework keeps the pages that were left, unpublished text
    included, hidden in the document, and Back could show one again.
    https://nextjs.org/docs/app/guides/preserving-ui-state#state-and-authentication
  */
  const { attempt, waiting, run } = useAttempt(() => {
    tellOtherTabsSignedOut();
    window.location.reload();
  });

  return (
    <span className="flex flex-wrap items-center gap-x-4">
      {attempt.kind === "failed" && (
        <span role="alert" className="notice-error text-[15px]">
          Still signed in. {attempt.message}
        </span>
      )}
      <button
        type="button"
        className="link cursor-pointer"
        aria-disabled={waiting}
        onClick={() => run(async () => (await authClient.signOut()).error)}
      >
        {waiting ? "Signing out…" : "Sign out"}
      </button>
    </span>
  );
}
