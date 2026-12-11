# ADR-004: One owner, signed in with a passkey and nothing else

Status: accepted

Date: 2026-12-11

## Context

The studio has one user, the site's owner. Whoever can sign in can publish on the site, so sign-in is the most valuable thing to attack.

## Decision

Use Better Auth with its passkey plugin, and switch on no other way to sign in: no password, no email link, no social account. A test confirms the password sign-up endpoint creates nobody.

The first passkey is enrolled at `/studio/setup` with `STUDIO_SETUP_TOKEN`, which exists only in the environment. The plugin's `resolveUser` hook applies the rule: refuse when a passkey already exists, when no token is configured, or when the token is wrong. A unique index allows one passkey per user, so the rule holds even if two enrolments race.

Sessions last seven days, are checked against the database on every request, and travel in a cookie that is `httpOnly`, `sameSite=lax`, and `secure` whenever the site's address is https.

The session is checked in three places. `src/proxy.ts` answers a signed-out request for any studio address with a redirect before anything renders. Every studio page calls `requireOwner()`, and every studio server action checks the session itself. The first exists because a page with a prebuilt shell has already answered "200" by the time its own check runs, which was found by testing: without it a signed-out visit got a 200 and was redirected only by script.

The four passkey endpoints allow 10 attempts per 15 minutes from one address. The count is kept in the database, because a counter in memory resets with every serverless instance. The address comes from the `x-forwarded-for` header, which the host sets.

If the passkey is lost, `pnpm studio:reset` deletes passkeys and sessions, and enrolment reopens.

## Alternatives considered

- **A password.** Phishable and guessable, and it would need reset by email, which means an email service.
- **Sign in with GitHub or Google.** Hands the keys to a third party and adds an integration. Nothing here needs it.
- **Hand-written WebAuthn with a session table.** Small for one user, but sign-in code is the last place to write from scratch. Better Auth is already used in the owner's other projects.
- **Managing several passkeys in the studio.** Deferred. A passkey synced through iCloud or Google already works on the owner's other devices.

## Consequences

- Losing the passkey means running a script with database access. That is deliberate: there is no recovery route for an attacker to try.
- The setup token cannot expire by itself, so the instructions say to remove it after enrolling. Enrolment is closed by then anyway.
- Passkeys are bound to the site's host. A preview deployment on another host cannot use the production passkey.
- The sign-in tables are Better Auth's. Their names and fields follow the library, not this project's conventions.
