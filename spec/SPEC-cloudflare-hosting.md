# Spec Delta: Hosting on Cloudflare Workers

Status: proposed, waiting for review

Changes the hosting decided in `spec/SPEC-studio.md` (Tech stack: Vercel). Everything this file does not mention is inherited from that spec unchanged.

## Objective

Serve the site and the studio from Cloudflare Workers at `jacked.dev`, with the database on Neon in Singapore, deployed from GitHub on every merge to `main`.

The owner chose Cloudflare over Vercel on 2026-12-15, because the domain and its DNS are already there.

Nothing a reader or the owner sees changes. What changes is where the app runs, how it reaches the database, how public pages are cached, and how the time limit on drawing Markdown is enforced.

## What a trial build showed

On 2026-12-15 the merged app (`9feaace`) was built with `@opennextjs/cloudflare` 1.21.0 and Wrangler 4.173.1 in a scratch copy. It was then run on the Workers runtime locally (`wrangler dev`) against the local Postgres. Nothing from the trial is committed.

| What | Result |
| --- | --- |
| Build | Succeeds. The adapter warns that "Cache Components are not fully supported on Cloudflare yet", and that its support for `proxy.ts` is experimental and "not officially maintained". |
| Size | 4.9 MB compressed. Workers Free allows 3 MiB, Workers Paid 10 MiB. |
| Database | Fails as built. The app keeps one connection pool per process, and a Worker may not use I/O that another request started ("This promise was created by a request that has since ended"). With a connection per request, the sign-in service answers. |
| Markdown time limit | `node:vm` is not there ("The runInThisContext method is not implemented"). |
| Prebuilt public pages | With the adapter's page cache (R2) and tag cache (D1) set up, the home page, the notes list, a prebuilt note and the sitemap are served correctly. |
| Pages drawn on request | Hang until the runtime cancels them after 30 seconds. That covers every note address not prebuilt at deploy, which is every note published afterwards, and the "not found" page for an unknown address. |
| Studio | `/studio` and `/studio/sign-in` answer 500, with nothing in the log. |

So the app cannot move as it is. What fails is Cache Components, which the public caching is built on (ADR-003), and which the adapter says it does not fully support yet. vinext, Cloudflare's other way to run Next.js, says the same of itself: "full `cacheComponents` behavior is still incomplete. Cache profiles, tags … do not yet match Next.js in every case."

## Size, corrected

When the hosting question was asked, Cloudflare was estimated at about one studio module. The trial makes it bigger. The public caching built in modules 1 and 4 has to be redone in an older style and retested on the Workers runtime, on top of the database and time-limit changes. Expect roughly modules 1 and 4 together. The launch waits until it is done.

It also costs $5 a month for Workers Paid, which this app needs for its size and for the CPU time a note takes to draw.

## Current behaviour

- Runs on Node.js (`next start` in the tests; Vercel was the plan).
- Public reads are functions marked `'use cache'`, tagged `notes`, with a 5-minute lifetime that expires after a day (ADR-003). Cache Components and Partial Prefetching are on. The note page uses `ensureStatic = "navigation"`, and the studio's segments use `instant = false`.
- Publishing, unpublishing and moving call `updateTag("notes")`, then `revalidateTag` once more six seconds later from `after()` (ADR-007).
- One `pg` pool of up to five connections per server process (ADR-001).
- Markdown is drawn inside `node:vm` with a 4-second timeout; publishing allows 2 seconds (ADR-005).
- `src/proxy.ts` redirects a signed-out request for `/studio` before anything renders. It exists because a page with a prebuilt shell has answered "200" before its own check runs. The guarded layout and every action check the session as well.

## New behaviour

### Runtime

- `@opennextjs/cloudflare` turns the output of `next build` into one Worker, `jacked`, with Node.js compatibility on. It is chosen over vinext because it runs Next.js's own build output, where vinext reimplements Next.js and lists gaps in the caching this app depends on.
- The account is on Workers Paid.

### Public caching without Cache Components

This replaces the mechanism in ADR-003. Its behaviour stays the same: tagged reads, refreshed on publish, five-minute lifetime.

- `cacheComponents` and `partialPrefetching` are turned off, and `'use cache'`, `cacheTag`, `cacheLife`, `ensureStatic` and `instant` go with them.
- The public reads keep the `notes` tag through the tagged data cache that works without Cache Components (`unstable_cache`, revalidated every 300 seconds). Public pages are prebuilt and revalidated on the same tag and lifetime.
- A note address that was not prebuilt is drawn on its first visit and then stored. An unknown address is a real 404.
- The studio's actions keep `updateTag("notes")` and the one later refresh. The race found in module 4 is tested again on the Workers runtime, because the adapter's tag cache (D1) and page cache (R2) keep time differently from `next start`.
- The adapter's caching needs an R2 bucket for pages, a D1 database for tags and a Durable Object queue for background refreshes.

### Studio guard

- With Cache Components off, studio pages no longer send a prebuilt shell first, so the guarded layout's own check is a real server redirect. `src/proxy.ts` is removed, and with it the adapter's experimental middleware support.
- Every action keeps checking the session itself, as now.

### Database

- A Neon project in AWS Singapore (`aws-ap-southeast-1`), on Postgres 16, the version the tests run on.
- The Worker reaches Neon through Hyperdrive, which keeps pooled connections close to the database. The app opens one connection per request, as Workers require. Smart Placement runs the Worker near the database, because a studio request makes several queries in a row.
- Two database roles:
  - `jacked_app`: reads and writes rows and nothing else. It is used through Hyperdrive and for the build's reads.
  - The owner role, used only by CI to apply migrations.
- Commands run with Node (`db:migrate`, `db:seed`, `studio:reset`) keep using a direct connection string.

### Markdown time limit

This replaces the mechanism in ADR-005. The behaviour stays the same.

- Markdown is drawn in a second, small Worker, `jacked-render`, reached through a service binding and given its own CPU limit of 4 seconds.
- A text that runs past that limit ends that Worker's call only. The site's Worker gets an error back and answers "too heavy", as it does today. Publishing still refuses a note that takes more than 2 seconds to draw, measured by the caller.
- The nesting limit and its check do not change.
- The first task of the plan checks that a call cut off at the limit can be told apart from other failures. If it cannot, the fallback is to rely on the site Worker's own CPU limit. The studio would then say "could not …" instead of "too heavy" for such a text. That fallback is asked for before it is taken.

### Domain

- `jacked.dev` becomes a Custom Domain of the Worker on the Cloudflare zone. `www.jacked.dev` redirects to it, once and permanently.
- The two records that point both names at Vercel today (`76.76.21.21` and `216.198.79.1`) are replaced at cut-over. That also ends today's loop between `jacked.dev` and `www.jacked.dev`.
- `NEXT_PUBLIC_SITE_URL` is `https://jacked.dev`, and the passkey is enrolled there.

### Deploying

- A GitHub Actions job runs on every push to `main`, only after the existing checks and browser tests pass. It applies migrations to Neon, builds with the adapter, and deploys, which also fills the page cache. A failing step stops the deploy.
- Rolling back means `wrangler rollback` to the previous version, which takes under a minute. Migrations stay additive (tables and columns added, nothing dropped or renamed in the same deploy), so the previous version still runs against the newer schema. Data is restored with Neon's point-in-time restore.
- Secrets live as Worker secrets in Cloudflare and as Actions secrets in GitHub, never in the repository. The Cloudflare API token CI uses is limited to this account's Workers, R2, D1 and Hyperdrive, and to the `jacked.dev` zone.
- Workers Logs is on and keeps the JSON lines the app already writes.

## Tech stack changes

| Added | Why |
| --- | --- |
| `@opennextjs/cloudflare` 1.21 | Builds the Worker from `next build` |
| `wrangler` 4.173 (development) | Runs the Worker locally and deploys it |
| Cloudflare Workers Paid, R2, D1, Durable Objects, Hyperdrive, Workers Logs | Hosting, the adapter's caches, database connections, logs |
| Neon (Free plan) | The Postgres, as before |

Nothing is removed apart from `src/proxy.ts`.

## Commands

| Command | Does |
| --- | --- |
| `pnpm build` | `next build` on Node, unchanged |
| `pnpm cf:build` | Builds the Worker with the adapter |
| `pnpm cf:preview` | Runs the built Worker on the Workers runtime locally, against the local Postgres |
| `pnpm test:e2e` | The browser tests, now against `cf:preview` |
| `pnpm cf:deploy` | Deploys. Run by CI only |

## Testing strategy

- Unit tests stay where the code stays. New ones cover the connection per request, how the render Worker's failures are told apart, and the new cached reads.
- The browser suite runs against the Worker build on the Workers runtime: `wrangler dev`, with local R2, D1 and Durable Objects, and Hyperdrive pointed at a local Postgres. CI does the same. `next start` is no longer what is tested, because it is not what runs.
- After each deploy, a smoke test runs against `https://jacked.dev`: the home page, a note and its `.md` copy, an unknown address (404), the `/studio` redirect, and the security headers.

## Success criteria

1. Every browser test that passes today passes against the Worker build, locally and in CI. A test whose expectation changes with the caching style, such as a cache header, is listed in the pull request with the reason.
2. A note published after a deploy, and so never prebuilt, is on every public page within five seconds, and its page draws on the first visit. An unknown address answers 404 at once.
3. An unpublish caught while the note's page is being rebuilt is gone within ten seconds, as now.
4. Text that takes too long or is nested too deep is refused as "too heavy" in the preview and on publish, as today. No reader ever gets a page that fails.
5. Signed out, `/studio` sends you to sign-in, and every action refuses.
6. `https://jacked.dev` serves the site. `www.jacked.dev` and `http://` each redirect once, with no loop. Every response carries the headers listed in the studio spec's Security section.
7. The owner enrols a passkey at `jacked.dev`, and the setup token is removed afterwards.
8. A merge to `main` deploys with no manual step, and a failing check or migration stops it. A rollback to the previous version is tried once and takes under a minute.
9. The Worker stays under 10 MiB compressed, and public pages still load none of the editor's code.
10. On the live site, the studio saves within about a second of pausing, from the owner's own connection.

What must not change: the data model, every screen, and the behaviour the studio spec sets for its four modules.

## Boundaries (changes only)

- **Always:** count something as done only after it passes on the Workers runtime, not on `next start`. Keep migrations additive.
- **Ask first:** deleting or changing anything in the Cloudflare account that this project did not create, including the zone's other DNS records; anything that costs money beyond Workers Paid; touching the Vercel project that serves `jacked.dev` today.
- **Never:** give the site the database owner role; put a token or connection string in the repository, a log or the chat; deploy from anywhere but CI, except one first deploy that sets up the account's resources, written down in the runbook.

## Decisions to record

- ADR-008: hosting on Cloudflare Workers with OpenNext, and why not vinext.
- ADR-003 and ADR-005 updated: the new mechanisms, the same behaviour.
- A runbook in `docs/` covering the account's resources, secrets, deploying, rolling back and restoring.

## Out of scope (deferred)

- **A preview deployment per pull request.** A preview version of a Worker shares the production Worker's bindings, so it would read and write production data. It needs its own Worker and a Neon branch.
- **Turning Cache Components back on** once the adapter supports it (opennextjs-cloudflare pull request 1318).
- **Backups** beyond Neon's restore window.
- **Images on R2**, already deferred in the studio spec.
- **An error-reporting service and uptime checks.**

## Open questions

1. **Cloudflare or Vercel, now that the size is known?** Cloudflare means the work above before launch. The alternative is to launch on Vercel now with the code as tested, keep the DNS on Cloudflare, and move once the adapter supports Cache Components.
2. **What serves `jacked.dev` today?** Both names point at a Vercel project, and each redirects to the other. The cut-over takes the address from that project. Is anything on it worth keeping?
3. **Should readers see `jacked.dev`, without `www`?** The spec assumes yes.
