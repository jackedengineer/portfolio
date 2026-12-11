/** The only sign-in endpoints the studio calls. Everything else the library offers is answered "not found". */
const USED = new Set([
  "/get-session",
  "/sign-out",
  "/enrolment/begin",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/generate-authenticate-options",
  "/passkey/verify-authentication",
]);

/**
 * Decide, before the sign-in service sees a request, whether to refuse it.
 * Returns the refusal, or null to let the request through.
 *
 * Two reasons to refuse here and not inside the service. The library has
 * dozens of endpoints this site never uses, and some of them change sign-in
 * state for anyone holding a session: an allowlist closes all of them at
 * once. And the service counts attempts before it routes, so a request from
 * another site, such as an image tag on a hostile page, could spend the
 * owner's ten attempts and lock them out.
 */
export function refuseBeforeSignIn(request: Request): Response | null {
  const path = new URL(request.url).pathname.replace(/^\/api\/auth/, "");
  if (!USED.has(path)) return new Response("Not found", { status: 404 });
  // Browsers send this header on every request. Absent means the caller is not a browser page.
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return new Response("Forbidden", { status: 403 });
  return null;
}
