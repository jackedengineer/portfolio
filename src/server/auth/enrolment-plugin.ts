import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import { z } from "zod";

import type { Database } from "@/db/database";

import { countPasskeys, decideEnrolment, ENROLMENT_MESSAGES } from "./enrolment";

const TICKET_COOKIE = "studio.enrolment";
export const TICKET_SECONDS = 300;

const REGISTRATION_PATHS = ["/passkey/generate-register-options", "/passkey/verify-registration"];

const refuse = (reason: keyof typeof ENROLMENT_MESSAGES) =>
  new APIError("FORBIDDEN", { message: ENROLMENT_MESSAGES[reason] });

/*
  How the first passkey gets enrolled.

  The setup token is posted once, in a request body, to /enrolment/begin. If
  it is right and no passkey exists, the browser gets a ticket: a signed
  cookie that lasts five minutes and is sent only to the sign-in service. The
  two registration endpoints then accept nothing but a live ticket.

  The passkey library can carry a token itself, but it puts it in the URL and
  stores it in a database row. The ticket keeps the token out of both. It also
  means a signed-in session is not enough to enrol a passkey: the rule below
  runs before the library looks at who is signed in.
  https://www.better-auth.com/docs/concepts/plugins
*/
export function enrolmentPlugin(deps: { db: Database; setupToken: string | undefined; secure: boolean }) {
  return {
    id: "studio-enrolment",
    endpoints: {
      beginEnrolment: createAuthEndpoint(
        "/enrolment/begin",
        { method: "POST", body: z.object({ token: z.string().max(512) }) },
        async (ctx) => {
          const decision = decideEnrolment({
            configuredToken: deps.setupToken,
            givenToken: ctx.body.token,
            passkeyCount: await countPasskeys(deps.db),
          });
          if (!decision.allowed) throw refuse(decision.reason);

          const expiresAt = Date.now() + TICKET_SECONDS * 1000;
          await ctx.setSignedCookie(TICKET_COOKIE, String(expiresAt), ctx.context.secret, {
            httpOnly: true,
            sameSite: "strict",
            secure: deps.secure,
            path: "/api/auth",
            maxAge: TICKET_SECONDS,
          });
          return ctx.json({ ok: true });
        },
      ),
    },
    hooks: {
      before: [
        {
          matcher: (ctx) => REGISTRATION_PATHS.includes(ctx.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            if ((await countPasskeys(deps.db)) > 0) throw refuse("closed");
            // The signature proves this site issued the ticket. The time inside it is the expiry.
            const ticket = await ctx.getSignedCookie(TICKET_COOKIE, ctx.context.secret);
            if (!ticket || !(Number(ticket) > Date.now())) throw refuse("wrong-token");
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
