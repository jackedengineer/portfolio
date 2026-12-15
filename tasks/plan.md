# Implementation plan: Cloudflare hosting at two addresses

Source spec: `spec/SPEC-cloudflare-hosting.md` (approved 2026-12-15)

Status: approved 2026-12-15

Tasks are in `tasks/todo.md`. The finished studio plan is in `tasks/archive/`.

## Overview

The site moves from Node.js to Cloudflare Workers, its database moves to Neon in Singapore, and it splits into two addresses: the portfolio at `jacked.dev` and the blog and studio at `blog.jacked.dev`. The work is 20 tasks in three modules, each built on its own branch, reviewed, and opened as one pull request. The third module is mostly setting up accounts and moving the domain, and needs the owner at four points.

| Module | Branch | Delivers | Tasks |
| --- | --- | --- | --- |
| `cf-runtime` | `feature/cf-runtime` | The app runs on the Workers runtime locally, at one address, with every browser test passing there | 1–9 |
| `two-addresses` | `feature/two-addresses` | Portfolio and blog at their own addresses, from one Worker | 10–14 |
| `go-live` | `feature/go-live` | Neon, Cloudflare, deploys from CI, the domain moved, the owner's passkey | 15–20 |

Build order: `cf-runtime` → `two-addresses` → `go-live`. The runtime comes first because it holds the unknowns; the addresses are plain routing on top of it.

## Versions this plan was checked against

Read from `package.json` and the registry: Next.js 16.4.6, `@opennextjs/cloudflare` 1.21.0 (requires Next.js 16.4.5 or later), Wrangler 4.173.1, `pg` 8.23.1, better-auth 1.7.28.

Facts confirmed in the bundled Next.js documentation before planning:

- `unstable_cache` still exists in Next.js 16. Its page says `use cache` replaces it "for most use cases" and recommends Cache Components, which this move cannot use. The previous caching model is documented in `02-guides/caching-without-cache-components.md`.
- The `revalidate`, `dynamic` and `dynamicParams` segment settings are removed only while Cache Components is on.
- Rewrites and redirects can match on the request's host with `has: [{ type: "host", value }]`. `beforeFiles` rewrites run before the app's own routes, `afterFiles` rewrites after its pages and before its dynamic routes.

Facts from the trial build (spec, "What a trial build showed") and from the adapter's documentation:

- A Worker must open its database connection inside the request. The adapter's documentation recommends Hyperdrive and a client per request.
- The adapter's caching for tags needs an R2 bucket, a D1 database and a Durable Object queue.

Every other library pattern is checked against its documentation in the task that first uses it, and the code links to the page.

## Findings from task 1 (2026-12-15)

A minimal Next.js 16.4.6 app, built with `@opennextjs/cloudflare` 1.21.0 and run with `wrangler dev` 4.173.1 (workerd 1.20261208.1), with the adapter's R2, D1 and Durable Object caches, a second Worker behind a service binding, and Hyperdrive pointed at the local Postgres. Nothing from it is committed.

| Question | Answer | How it was shown |
| --- | --- | --- |
| (a) Pages drawn on request, 404, and refresh by tag with Cache Components off | **Yes.** Pages marked dynamic answered in 20–90 ms; an unknown note answered 404. `revalidateTag("notes", { expire: 0 })` from a route handler, and `updateTag("notes")` from a server action, showed on both hosts on the next request; an unpublished note answered 404 at once. | `curl` with a `Host` header; a Chromium script that added and removed notes through a server action form |
| (a) What the tag cache needs | Its D1 table must exist. Without it every read logged `no such table: revalidations` and nothing refreshed. `opennextjs-cloudflare populateCache local` creates it, and deploys must run the same step remotely. | Worker log, then the same check after `populateCache` |
| (b) Host rules, and does `wrangler dev` keep the host | **Yes to both.** A request with `Host: blog.localhost:8787` reached the app with that host in its URL. `/` on the blog was rewritten to the notes list and `/first` to the note; `/notes/first` redirected to `blog.localhost/first` from the portfolio and to `/first` on the blog; `www.localhost/x/y` redirected to `localhost/x/y`. Every redirect was a single 308. | `curl` against an echo route and each rule |
| (c) Can the caller's timer fire while the drawing Worker runs | **No.** A 1.3-second loop in the second Worker finished before a 1-second timer in the caller fired, and a 6.5-second loop ran to the end. Both Workers ran on one thread, and the local runtime enforced no CPU limit (`cpu_ms: 3000` was set). Cloudflare's documentation says the same of production: "By default, both Workers run on the same thread of the same Cloudflare server." It does not say whether the called Worker's CPU limit applies on its own. | `/api/draw?n=…` timing the race |
| (c) Can the caller measure the call afterwards | **Yes.** The caller's clock moved across the call (1279 ms and 6498 ms measured), because a call through a binding counts as waiting. | Same |
| (d) Chromium on `blog.localhost`, and test-runner requests | **Yes.** Chromium resolved `blog.localhost` itself. Playwright's request client sent `Host: blog.localhost:8787` to `127.0.0.1:8787` and the app saw that host; without it Node failed with `ENOTFOUND`. | A Playwright script |
| Database through local Hyperdrive | **Yes.** A `pg` client opened inside the request with the binding's connection string, queried and closed. | `/api/pg` |

What changed because of it:

- The time limit measures instead of interrupting (spec, "Markdown time limit", revised). The runaway case is checked on the live site in task 17.
- Task 2 runs `populateCache local` as part of `cf:preview`, and task 18's deploy runs it remotely.
- No fallback from the risks table was needed for (a), (b) or (d).

## Architecture decisions

1. **One Worker for both addresses.** Both share one cache, so a publish refreshes the portfolio's latest notes and the blog together. Two Workers would need two caches kept in step.
2. **The host picks the route in `next.config.ts`; pages never read the host.** Middleware could route too, but the adapter calls its support for `proxy.ts` experimental, and a page that reads the host cannot be cached.
3. **Notes sit at the top of `blog.jacked.dev`.** `blog.jacked.dev/notes/<address>` would repeat itself. The price is that a note cannot take the name of a route, which a test enforces.
4. **The build is hermetic.** It reads no database and draws no Markdown, so CI's build needs no database credentials and a deploy never depends on the database being up. Pages are drawn per request from cached data. This costs a few milliseconds of CPU per page view, and leaves one cache to refresh on publish instead of two.
5. **Markdown is drawn in its own Worker, and the caller measures the time.** A Worker's clock stands still while its code runs, so a drawing cannot time itself. A call through a service binding counts as waiting, so the site's Worker can measure it and answer "too heavy" afterwards. A CPU limit, not the caller, ends a runaway drawing.
6. **The renderer splits in two:** Markdown to a tree (the drawing Worker, and tests in process) and tree to page (the site's Worker). The tree is plain data, so it crosses the binding and the cache unchanged.
7. **One module builds every address.** Links, canonical addresses, feed and sitemap entries and redirects all call it, so moving an address later is one change.
8. **Least privilege throughout.** The site's database role writes rows only. The CI token deploys only. Secrets go from the tool that makes them straight into the one that stores them.
9. **The blog goes live before the portfolio.** Nothing works at `blog.jacked.dev` today, so checking the real stack there risks nothing. `jacked.dev` moves only after that works.
10. **Each decision is written down when it is built:** ADR-008 (task 9), ADR-009 (task 11), and updates to ADR-001 (task 3), ADR-003 (task 4) and ADR-005 (task 7).

## Threat model, changes only

The studio plan's threat model still holds. This move adds:

| Threat | Answer | Proved by |
| --- | --- | --- |
| The Worker reached at an address that skips its domain settings | `workers.dev` and preview addresses off; the drawing Worker has no address at all | Tasks 2, 17 |
| A redirect that sends readers to a host taken from the request | Redirect targets fixed at build time | Task 11 |
| The session cookie sent to the portfolio | Cookies carry no `Domain` and live on `blog.jacked.dev` | Task 14 |
| A note shadowing the studio or an API route | Reserved addresses, derived from the route folders | Task 10 |
| The site's credentials used to change the schema | `jacked_app` can only read and write rows | Task 16 |
| A leaked deploy token | The CI token can only deploy; the setup token is deleted after cut-over | Tasks 18, 20 |
| A connection string or secret in a log, the chat or the repository | Piped between tools, never printed; secret scan before each commit | Tasks 16, 17 |
| The Hyperdrive cache serving the studio stale reads | Query caching off | Task 16 |
| A runaway drawing holding the site's Worker | Runs in the drawing Worker under its own CPU limit | Tasks 6, 7 |

## Task list

### Module 1: `cf-runtime` (branch `feature/cf-runtime`)

- [x] Task 1: Prove the four unknowns on the Workers runtime
- [x] Task 2: Build the site's Worker
- [x] Task 3: Open the database connection per request
- [x] Task 4: Public caching without Cache Components
- [x] Task 5: Studio guard without `proxy.ts`
- [x] Task 6: The drawing Worker
- [x] Task 7: The site's Worker asks the drawing Worker and keeps the time
- [x] Task 8: The browser suite runs on the Workers runtime
- [x] Task 9: Record the hosting decision

### Checkpoint: after task 1

- [x] Each unknown has an answer, and a fallback is chosen for any that failed. If a fallback changes what the spec promises, stop and ask the owner.

### Checkpoint: Module 1

- [x] Every browser test passes on the Workers runtime, locally and in CI
- [x] Code and security reviews done, their findings fixed, pull request opened

### Module 2: `two-addresses` (branch `feature/two-addresses`)

- [x] Task 10: Addresses in one place, and reserved addresses
- [x] Task 11: Route by host
- [x] Task 12: Public pages link to the right address
- [x] Task 13: Feed, Markdown copies, `llms.txt` and the studio's links
- [x] Task 14: The studio and sign-in on the blog's address

### Checkpoint: Module 2

- [x] Every row of the spec's two address tables is a passing browser test on the Workers runtime
- [x] Code, security and accessibility reviews done, their findings fixed, pull request opened (#8)

### Module 3: `go-live` (branch `feature/go-live`)

- [ ] Task 15: Accounts and access (owner)
- [ ] Task 16: The database on Neon
- [ ] Task 17: Cloudflare resources, and the blog live at `blog.jacked.dev`
- [ ] Task 18: Deploy from CI
- [ ] Task 19: Move `jacked.dev` and `www.jacked.dev`
- [ ] Task 20: The owner's passkey, and launch checks

### Checkpoint: Launch

- [ ] Success criteria 1–12 of the spec met, with how each was checked written in the pull request
- [ ] The setup token for Cloudflare is deleted, and the studio's setup token removed
- [ ] The spec's status is "implemented", and its outcome folded into `spec/SPEC-studio.md`

## What the owner does, and when

| When | What | Why it is yours |
| --- | --- | --- |
| Task 15 | Move the Cloudflare account to Workers Paid ($5 a month) | A purchase |
| Task 15 | Create a Cloudflare API token for setting up, and enter it in the secure form I open. Permissions are listed in task 15. | It acts on your account. I never see its value. |
| Task 15 | Create a Neon account if you have none, and enter a Neon API key in the secure form | Same |
| Task 18 | Create a second, narrower Cloudflare token for CI, and add it and the database's owner connection string as GitHub Actions secrets | This session cannot write GitHub secrets |
| Task 19 | Give values for email, résumé and lifts, or say to launch with them hidden | Your content |
| Task 20 | Set the studio's setup token in Cloudflare, enrol your passkey at `blog.jacked.dev/studio/setup`, then remove the token and delete the setup token for Cloudflare | Only you should know the setup token |

You don't need to give me any passwords or use a browser on my behalf: the API tokens cover everything, and each can be revoked on its own.

## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| The adapter ignores host conditions in rewrites and redirects | High: the two addresses need another router | Task 1 checks it first. Fallback: a small entry file in front of the adapter that rewrites the request's path by host before Next.js sees it. |
| `wrangler dev` does not keep the request's host | Medium: the two addresses cannot be tested on the Workers runtime locally | Task 1 checks it. Fallback: the host rules are tested with `next start` locally, and on the real hosts by the smoke test after every deploy. |
| The data cache refreshes on publish more slowly in D1 than on Node | Medium: success criteria 2 and 3 | Task 4 builds it, task 8 retests the race on the Workers runtime. Fallback: a third refresh, or the adapter's regional cache with a shorter lifetime. |
| It is undocumented whether the drawing Worker's CPU limit applies on its own when called through a binding (confirmed locally: the local runtime enforces no CPU limit) | Medium: a runaway text may end the studio's request instead of answering "too heavy" | The measured time answers "too heavy" for every text that finishes. Task 17 checks a runaway text on the live site; if it ends the request, the owner is asked whether to accept "could not draw" for such texts. |
| Node cannot resolve `blog.localhost` (confirmed: `ENOTFOUND`) | Low: test-runner requests to the blog fail | Requests go to `127.0.0.1` with the host in the `Host` header (task 1 checks Playwright allows it). Fallback: a hosts entry written by CI only. |
| A Worker is over 10 MiB | Medium: no deploy | Task 2 measures, `cf:size` fails the build early. Moving the Markdown libraries out removes the largest part. |
| Neon's free plan sleeps after five idle minutes | Medium: the first save after a pause can take more than a second (criterion 12) | Measured in task 20. If it misses, the owner decides between that and Neon's paid plan. |
| Roles Neon creates get broad rights | Medium: least privilege | `jacked_app` is made with SQL (task 16), so Neon cannot show its password; it lives only in Hyperdrive. |
| Custom Domains refuse to attach while an old record exists | Low: a few seconds without the address | `blog.jacked.dev` has no record of its own, only the wildcard, so it attaches without deleting anything. For `jacked.dev` and `www`, each old record is deleted immediately before attaching. |
| CI's token needs zone rights to keep the Custom Domains declared in config | Low: a broader CI token | Task 18 checks Cloudflare's documentation and grants the least that deploys. |

## Open questions

1. The portfolio's placeholders (email, résumé, lifts): values, or hide them, before task 19.
