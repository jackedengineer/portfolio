# ADR-004: One owner, signed in with a passkey and nothing else

Status: accepted

Date: 2026-12-11

## Context

The studio has one user, the site's owner. Whoever can sign in can publish on the site, so sign-in is the most valuable thing to attack.

## Decision

Use Better Auth with its passkey plugin, and switch on no other way to sign in: no password, no email link, no social account.

**Enrolling the first passkey.** The owner types `STUDIO_SETUP_TOKEN`, which exists only in the environment, at `/studio/setup`. The browser posts it once, in a request body, to `/api/auth/enrolment/begin`. If the token is right and no passkey exists, the browser gets a ticket: a signed, `httpOnly`, `sameSite=strict` cookie that lasts five minutes and is sent only to the sign-in service. The two registration endpoints accept nothing but a live ticket, and refuse once a passkey exists. A unique index allows one passkey per user, so the rule holds even if two enrolments race.

The passkey plugin can carry a token itself, as its `context` value. The first version did that. Review showed the plugin puts that value in the URL and stores it in a database row, which broke the rule that the token is never stored or logged. Review also showed that with a session present the plugin skips the token check entirely, so a copied session cookie could delete the owner's passkey and enrol another. The ticket fixes both: the token is never in a URL or a row, and the rule runs before the plugin looks at who is signed in.

**The device.** It must hold the passkey itself and must verify the person (fingerprint, face or PIN). Without the first, a key could enrol and then be unable to sign in, with enrolment already closed.

**Endpoints.** The route in front of the sign-in service answers only the seven endpoints the studio calls and "not found" for the rest of the library's surface, including the ones that delete or rename a passkey. It also refuses requests that a browser marks as coming from another site, because the service counts attempts before it routes: without that, an image tag on a hostile page could spend the owner's attempts and lock them out.

**Sessions.** A session ends seven days after sign-in and is not extended by being used, so a copied cookie cannot be kept alive. It is checked against the database on every request. The cookie is `httpOnly`, `sameSite=lax`, and `secure` whenever the site's address is https.

The session is checked in three places. `src/proxy.ts` answers a signed-out request for any studio address with a redirect before anything renders. Every studio page calls `requireOwner()`, and every studio server action checks the session itself. The first exists because a page with a prebuilt shell has already answered "200" by the time its own check runs, which was found by testing: without it a signed-out visit got a 200 and was redirected only by script.

**Rate limits.** The enrolment and passkey endpoints allow 10 attempts per 15 minutes from one address. The count is kept in the database, because a counter in memory resets with every serverless instance. The address comes from the `x-forwarded-for` header, which the host sets.

**A lost passkey.** `pnpm studio:reset --yes=<database name>` deletes passkeys, sessions and half-finished attempts, and enrolment reopens. It must be told the name of the database it is pointed at.

## Alternatives considered

- **A password.** Phishable and guessable, and it would need reset by email, which means an email service.
- **Sign in with GitHub or Google.** Hands the keys to a third party and adds an integration. Nothing here needs it.
- **Hand-written WebAuthn with a session table.** Small for one user, but sign-in code is the last place to write from scratch. Better Auth is already used in the owner's other projects.
- **Managing several passkeys in the studio.** Deferred. A passkey synced through iCloud or Google already works on the owner's other devices.

## Consequences

- Losing the passkey means running a script with database access. That is deliberate: there is no recovery route for an attacker to try.
- The setup token cannot expire by itself, so the instructions say to remove it after enrolling. Enrolment is closed by then anyway.
- The rate limit protects little: the token is 256 random bits and a passkey cannot be guessed. What it bounds is noise. Someone on the owner's own network can still spend the ten attempts and lock sign-in for fifteen minutes.
- The limit trusts the host to set the address header. See the update below for Cloudflare.
- Signing in on a second device does not end the session on the first. Only sign-out, expiry or a reset does.
- Passkeys are bound to the site's host. A preview deployment on another host cannot use the production passkey.
- The sign-in tables are Better Auth's. Their names and fields follow the library, not this project's conventions.

## Update, 2026-12-15: on Cloudflare Workers

The site moved to Cloudflare Workers (ADR-008). Two things changed.

- **The session is checked in two places, not three.** `src/proxy.ts` is gone: the adapter runs Node middleware only experimentally, and it failed there. It existed because a prebuilt page shell had answered "200" before the page's own check ran. With Cache Components off (ADR-003) there is no prebuilt shell, so the guarded layout's `requireOwner()` runs before anything is sent and answers a signed-out visit with a real 307. Every studio server action still checks the session itself. The browser tests check both a studio page and a note's address in the studio, signed out.
- **The rate limit reads `cf-connecting-ip` on Workers.** Cloudflare only appends to an `x-forwarded-for` the caller sent, so its first entry is the caller's choice, and the library skips a header with more than one address, which would put every caller in one shared count. `cf-connecting-ip` is Cloudflare's own header for the caller's address. Under Node (local and CI) the limit still reads `x-forwarded-for`. Cloudflare's documentation does not say outright that a caller cannot set `cf-connecting-ip` on a request that reaches a Worker, so the live site is tested for it: attempts that each forge a different value must still be counted as one caller (task 17).


## Update, 2026-12-15: the studio lives on the blog's address

The site now has two addresses: the portfolio at `jacked.dev` and the blog at `blog.jacked.dev` (ADR-009). The studio and its sign-in moved to the blog.

- **Bound to the blog.** The sign-in service's base address and its one trusted origin are the blog's. The passkey's relying party is `blog.jacked.dev`, so a passkey made there works only there.
- **The cookie is the blog's alone.** It is set with no `Domain`, so the browser keeps it for `blog.jacked.dev` and never sends it to `jacked.dev` or any other subdomain. A browser test checks that the cookie's host is the blog's and that a visit to the portfolio goes without it.
- **The portfolio hands over.** `jacked.dev/studio…` and `jacked.dev/api/auth…` redirect permanently to the same paths on the blog. A 308 keeps the method, so a sign-in posted from a portfolio page arrives at the blog from another site, and the sign-in gate refuses it before the service runs: the browser marks it `Sec-Fetch-Site: same-site`, and the gate refuses that and `cross-site` (`src/server/auth/gate.ts`). The service's trusted-origin check does not cover this case, because it only looks at requests that carry a cookie. A browser test sends one.
- **The owner's record is named after the host** (`owner@blog.jacked.dev`). It is internal: no mail is sent to it.

Consequences:

- Moving the blog to another address means enrolling a new passkey there: run `pnpm studio:reset`, set a setup token, and enrol at the new address. The old owner record is left behind with the old host in its name.
- Local development signs in at `blog.localhost`, not `localhost`. A passkey enrolled at `localhost` before this change no longer works; reset and enrol again.
