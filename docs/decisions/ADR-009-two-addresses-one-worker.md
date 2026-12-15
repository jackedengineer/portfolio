# ADR-009: Two addresses from one Worker, routed by host

Status: accepted

Date: 2026-12-15

## Context

The owner chose two addresses (`spec/SPEC-cloudflare-hosting.md`, "Two addresses"):

- `jacked.dev` for the portfolio.
- `blog.jacked.dev` for the notes, their Markdown copies, the feed and the studio. Notes sit at the top of the blog's address: `blog.jacked.dev/<address>`.

Until now there was one address. Notes were at `/notes/<address>` and every link was a path.

## Decision

One Worker serves both addresses. The request's host picks the route, in `next.config.ts`, and no page reads the host.

- **Routing.** Redirects and rewrites in `next.config.ts` match on the host:
  - `www` goes to the portfolio.
  - The blog's own pages are taken off the portfolio.
  - The blog's short addresses are rewritten to the routes that already exist (`/` to `/notes`, `/<address>` to `/notes/<address>`, `/<address>.md` to `/md/<address>.md`).
  - Its `robots.txt` and `sitemap.xml` are rewritten to their own routes under `/blog/`.
  - The note rewrite runs after the app's own routes, so `/studio`, `/api` and the rest are found first.
- **Redirect targets are fixed at build time.** Every redirect names a full origin from the build settings, never one taken from the request, so a forged `Host` or `X-Forwarded-Host` header cannot send a visitor somewhere else. A browser test sends forged headers and checks the target.
- **One place builds addresses.** `src/lib/addresses.ts` reads `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_BLOG_URL`, refuses a missing or malformed value, or two equal ones, and builds every link, canonical address, feed entry and sitemap entry. The build stops on a bad value.
- **Notes cannot take the blog's own names.** A note's address may not be the name of a top-level route folder (`studio`, `api`, `notes`, `md`, `blog`, ...). A unit test reads `src/app` for the folder names, so a new route cannot quietly hide a note.
- **Pages never read the host.** A unit test scans `src/` for reads of the `host` header (`src/db` excepted, where the database URL's host is meant). Pages therefore stay cacheable, and the same page is never stored twice under two hosts.
- **The studio and its cookies live on the blog only.** Its sign-in base address and trusted origin are the blog's. Cookies carry no `Domain`, so `jacked.dev` never receives them. The passkey is bound to `blog.jacked.dev` (task 14, ADR-004).

Locally the addresses are `localhost`, `blog.localhost` and `www.localhost` on one port. Browsers resolve `*.localhost` to the machine itself; Node does not, so tests that call the server directly send a `Host` header to `127.0.0.1` instead.

## Alternatives considered

- **Two Workers, one per address.** Each would have its own build, cache and deploy, from one codebase, with a setting to pick the half it serves. That is twice the deploys and twice the cache for a site this size. Links between the two would still need one address module, and a note's page would need either both Workers or a fetch between them.
- **Reading the host in a proxy or in pages.** A proxy (`proxy.ts`) that rewrites by host would put a function in front of every request, including static pages. That is the piece module 1 removed. Reading the host in pages makes them depend on the request, so they cannot be cached as one page.
- **Notes at `blog.jacked.dev/notes/<address>`.** That needs no rewrite for notes, but the owner asked for notes at the top of the blog's address, and `/notes/` in the address only repeats the subdomain.

## Consequences

- A new top-level route on the blog takes its name away from notes. The reserved-names test fails until the name is in the reserved list, and creating or renaming a note to it is refused.
- The note rewrite runs after the app's routes. A note can therefore never shadow a route, but a route always shadows a note with the same name. That is why the reserved list exists.
- Redirects from the portfolio to the blog are permanent (308). A mistake in one is cached by browsers, so each row of the spec's tables is a browser test.
- Workers answer a redirect within the same host with a relative `Location`. Tests resolve `Location` against the request's address instead of comparing strings.
- Moving either address is a change to one build setting, plus a new passkey if the blog moves.
