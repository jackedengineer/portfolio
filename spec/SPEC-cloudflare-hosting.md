# Spec Delta: Hosting on Cloudflare Workers, at two addresses

Status: approved 2026-12-15

Changes the hosting decided in `spec/SPEC-studio.md` (Tech stack: Vercel). Everything this file does not mention is inherited from that spec unchanged.

## Objective

Serve the site from Cloudflare Workers at two addresses, with the database on Neon in Singapore, deployed from GitHub on every merge to `main`:

- `jacked.dev` is the portfolio: the home page, with the work and the latest notes.
- `blog.jacked.dev` is the blog: the notes, their Markdown copies, the feed and the studio.

The owner chose Cloudflare over Vercel on 2026-12-15, because the domain and its DNS are already there. The same day they chose the two addresses, and `jacked.dev` without `www`.

Every screen keeps its content and behaviour. What changes is where the app runs, how it reaches the database, how public pages are cached, how the time limit on drawing Markdown is enforced, and the address each page is served at.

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

## Size

When the hosting question was asked, Cloudflare was estimated at about one studio module. The trial makes it bigger. The public caching built in modules 1 and 4 has to be redone in an older style and retested on the Workers runtime, on top of the database and time-limit changes. The two addresses add a module of their own. Expect roughly three modules, the last of which is mostly setting up accounts and moving the domain. The launch waits until it is done.

It also costs $5 a month for Workers Paid, which this app needs for its size and for the CPU time a note takes to draw.

## Current behaviour

- Everything is served at one address. Notes live at `/notes/<address>`, their Markdown copies at `/notes/<address>.md`, and the studio at `/studio`.
- Runs on Node.js (`next start` in the tests; Vercel was the plan).
- Public reads are functions marked `'use cache'`, tagged `notes`, with a 5-minute lifetime that expires after a day (ADR-003). Cache Components and Partial Prefetching are on. The note page uses `ensureStatic = "navigation"`, and the studio's segments use `instant = false`.
- Publishing, unpublishing and moving call `updateTag("notes")`, then `revalidateTag` once more six seconds later from `after()` (ADR-007).
- One `pg` pool of up to five connections per server process (ADR-001).
- Markdown is drawn inside `node:vm` with a 4-second timeout; publishing allows 2 seconds (ADR-005).
- `src/proxy.ts` redirects a signed-out request for `/studio` before anything renders. It exists because a page with a prebuilt shell has answered "200" before its own check runs. The guarded layout and every action check the session as well.
- The passkey is bound to the site's one hostname.

## New behaviour

### Runtime

- `@opennextjs/cloudflare` turns the output of `next build` into one Worker, `jacked`, with Node.js compatibility on. It is chosen over vinext because it runs Next.js's own build output, where vinext reimplements Next.js and lists gaps in the caching this app depends on.
- One Worker serves both addresses. It is reachable only at its own domains: the `workers.dev` address and preview addresses are off.
- The account is on Workers Paid.

### Two addresses

**`jacked.dev`, the portfolio**

| Address | Serves |
| --- | --- |
| `/` | The home page: the work and the latest notes. Each note links to its address on `blog.jacked.dev`. |
| `/robots.txt`, `/sitemap.xml` | This address's own. The sitemap lists only the home page. |
| `/llms.txt` | The same text as on `blog.jacked.dev`, with full addresses. |
| `/notes`, `/notes/<address>`, `/notes/<address>.md`, `/studio…`, `/api/auth…`, `/feed.xml`, `/md/…` | A permanent redirect to the same thing on `blog.jacked.dev` |

`www.jacked.dev/<path>` redirects permanently to `jacked.dev/<path>`.

**`blog.jacked.dev`, the blog**

| Address | Serves |
| --- | --- |
| `/` | The notes list |
| `/<address>` | A note |
| `/<address>.md` | The note's Markdown copy |
| `/feed.xml`, `/llms.txt` | The feed and the index for language models |
| `/robots.txt`, `/sitemap.xml` | This address's own. The sitemap lists the notes list and every note. `robots.txt` keeps crawlers out of the studio. |
| `/studio…`, `/api/auth…` | The studio and its sign-in, as today |
| `/notes`, `/notes/<address>`, `/notes/<address>.md` | A permanent redirect to `/`, `/<address>` and `/<address>.md` |

Rules that hold this together:

- **One place builds addresses.** Every link, canonical address, feed entry, sitemap entry and redirect comes from one module. The two origins are build settings: `NEXT_PUBLIC_SITE_URL` (`https://jacked.dev`) and `NEXT_PUBLIC_BLOG_URL` (`https://blog.jacked.dev`).
- **The host picks the route; routes do not read the host.** `next.config.ts` maps each address to a route with redirects and rewrites that match on the host. Pages never look at the `Host` header, so they stay cacheable, and the same page is never stored twice. Redirect targets are fixed at build time, never taken from the request.
- **A note cannot take an address the blog uses.** The studio refuses any address that is the name of a top-level route, such as `studio`, `api`, `notes` or `md`. A test reads the route folders, so a new route cannot quietly hide a note.
- **The studio and its cookies live on `blog.jacked.dev` only.** The sign-in service's base address and trusted origin are the blog's. Cookies carry no `Domain`, so `jacked.dev` never receives them. The passkey is bound to `blog.jacked.dev`.
- **A moved note** redirects from its old address to its new one on `blog.jacked.dev`, as today.

Locally the two addresses are `localhost` and `blog.localhost` on the same port, and `www.localhost` stands in for `www`.

### Public caching without Cache Components

This replaces the mechanism in ADR-003. Its behaviour stays the same: tagged reads, refreshed on publish, five-minute lifetime.

- `cacheComponents` and `partialPrefetching` are turned off, and `'use cache'`, `cacheTag`, `cacheLife`, `ensureStatic` and `instant` go with them.
- **The build reads no database and draws no Markdown.** Pages that show notes are drawn on each request from cached data instead of being stored whole. This keeps the build free of database credentials, and leaves one cache to refresh instead of two.
- The cached data is the list of published notes, each note, and each note's drawn content. All of it keeps the `notes` tag through the tagged data cache that works without Cache Components (`unstable_cache`), refreshed every 300 seconds and on every publish, unpublish and move.
- After a deploy the cache starts empty. The smoke test visits every note, so readers do not pay for the first draw. An unknown address is a real 404.
- The studio's actions keep `updateTag("notes")` and the one later refresh. The race found in module 4 is tested again on the Workers runtime, because the adapter's tag cache (D1) and page cache (R2) keep time differently from `next start`.
- The adapter's caching needs an R2 bucket for pages, a D1 database for tags and a Durable Object queue for background refreshes.

### Studio guard

- With Cache Components off, studio pages no longer send a prebuilt shell first, so the guarded layout's own check is a real server redirect. `src/proxy.ts` is removed, and with it the adapter's experimental middleware support.
- Every action keeps checking the session itself, as now.

### Database

- A Neon project in AWS Singapore (`aws-ap-southeast-1`), on Postgres 16, the version the tests run on.
- The Worker reaches Neon through Hyperdrive, which keeps pooled connections close to the database. Hyperdrive connects to Neon's direct endpoint, not Neon's own pooler. The app opens one connection per request, as Workers require. Smart Placement runs the Worker near the database, because a studio request makes several queries in a row.
- **Hyperdrive's query cache is off.** The app's tagged cache is the only cache. With Hyperdrive caching reads, the studio would not see its own saves and a publish would take up to a minute to show.
- Two database roles:
  - `jacked_app`: reads and writes rows and nothing else. It is created with SQL, not through Neon, because roles Neon creates get broad rights. It is used only through Hyperdrive, and its password exists only in Hyperdrive's settings.
  - The owner role, used only by CI to apply migrations. Its connection string is the one database secret in GitHub.
- Commands run with Node (`db:migrate`, `db:seed`, `studio:reset`) keep using a direct connection string.

### Markdown time limit

This replaces the mechanism in ADR-005. The behaviour stays the same: text that takes too long or is nested too deep is refused as "too heavy", in the preview, the history and on publish.

- Markdown is drawn in a second, small Worker, `jacked-render`, which the site's Worker calls through a service binding. It has no address of its own. It returns the drawn note as data, and the site turns that into the page.
- **The caller measures the time.** Inside a Worker the clock stands still while code runs, so a drawing cannot be timed from inside either Worker. A call to another Worker counts as waiting, so the caller's clock moves across it. The site's Worker answers "too heavy" when a drawing took longer than 4 seconds for the preview and history, or 2 seconds on publish, whether or not it finished.
- **The caller cannot cut a drawing short.** By default both Workers run on the same thread, so the caller waits until the drawing ends. Cloudflare's documentation says so, and task 1 saw it locally.
- **A CPU limit ends a runaway drawing.** The drawing Worker's limit is 5 seconds. Cloudflare's documentation does not say whether that limit applies to a call through a binding on its own, or whether the time counts against the site's request, and the local runtime enforces neither. Task 17 checks it on the live site with a deliberately slow text. If the time counts against the request, a runaway text ends that request, and the studio says it could not draw that one text instead of "too heavy". That is the fallback the approved spec named, and the owner is asked before it is accepted.
- The nesting limit and its check do not change, and are answered as "too heavy" as now.
- The Markdown libraries live only in the drawing Worker. The site's Worker does not bundle them, which also keeps it under the size limit.
- Tests and `pnpm dev` draw in the same process instead, as now. A production build without the binding refuses to draw rather than falling back.

Two earlier versions of this section did not survive. The approved one had the drawing Worker's CPU limit enforce the 4 seconds. The next had a timer in the caller give up after 4 seconds; task 1 showed that timer cannot fire while the drawing runs.

### Domain

- `jacked.dev`, `blog.jacked.dev` and `www.jacked.dev` become Custom Domains of the Worker on the Cloudflare zone. Cloudflare then owns their DNS records and certificates.
- `blog.jacked.dev` has no record of its own today. A wildcard CNAME sends every unnamed subdomain of `jacked.dev` to a Railway app (`153.52.255.88`), which has no certificate for them. The Custom Domain adds a record for `blog` alone, which takes precedence; the wildcard stays unless the owner decides otherwise (open question 2).
- `jacked.dev` and `www.jacked.dev` have A records to Vercel today (`76.76.21.21` and `216.198.79.1`), and each redirects to the other in a loop. They are replaced at cut-over, which also ends the loop.
- No other record on the zone changes. The Vercel project is left as it is; the owner can delete it.
- "Always Use HTTPS" is on for the zone, so `http://` redirects once to `https://`.
- The passkey is enrolled at `blog.jacked.dev`.

### Deploying

- **The blog goes live before the portfolio.** The first deploy attaches only `blog.jacked.dev`, where the blog and studio are checked on the real stack. `jacked.dev` and `www` move after that.
- A GitHub Actions job runs on every push to `main`, only after the existing checks and browser tests pass. It applies migrations to Neon, builds with the adapter, deploys both Workers, then runs the smoke test. A failing step stops the deploy.
- Rolling back means `wrangler rollback` to the previous version, which takes under a minute. Migrations stay additive (tables and columns added, nothing dropped or renamed in the same deploy), so the previous version still runs against the newer schema. Data is restored with Neon's point-in-time restore.
- Secrets live as Worker secrets in Cloudflare and as Actions secrets in GitHub, never in the repository. Two Cloudflare API tokens are used: one to set up the account, which the owner deletes after cut-over, and one for CI, limited to deploying.
- GitHub holds two secrets: the CI token and the owner role's connection string. The owner adds both in GitHub's settings, because this session cannot write Actions secrets. The account ID is not a secret and is committed.
- Workers Logs is on and keeps the JSON lines the app already writes.

## Tech stack changes

| Added | Why |
| --- | --- |
| `@opennextjs/cloudflare` 1.21 | Builds the Worker from `next build` |
| `wrangler` 4.173 (development) | Runs the Workers locally and deploys them |
| Cloudflare Workers Paid, R2, D1, Durable Objects, Hyperdrive, Workers Logs | Hosting, the adapter's caches, database connections, logs |
| Neon (Free plan) | The Postgres, as before |

No new library is added to the app: the site's Worker turns the drawing Worker's answer into the page with `hast-util-to-jsx-runtime`, which the renderer already uses. Nothing is removed apart from `src/proxy.ts`.

## Commands

| Command | Does |
| --- | --- |
| `pnpm dev` | `next dev`, serving the portfolio at `localhost:3000` and the blog at `blog.localhost:3000` |
| `pnpm build` | `next build` on Node, unchanged |
| `pnpm cf:build` | Builds both Workers |
| `pnpm cf:preview` | Runs both built Workers on the Workers runtime locally, against the local Postgres |
| `pnpm cf:size` | Fails if either Worker is over its size budget |
| `pnpm test:e2e` | The browser tests, now against `cf:preview` |
| `pnpm smoke <origin>` | The post-deploy checks against a live site |
| `pnpm cf:deploy` | Deploys. Run by CI only |

## Testing strategy

- Unit tests stay where the code stays. New ones cover the address module, the reserved addresses, the connection per request, the caller's timer and how each failure of the drawing Worker is answered, and the new cached reads.
- The browser suite runs against the Worker build on the Workers runtime: `wrangler dev` with both Workers, local R2, D1 and Durable Objects, and Hyperdrive pointed at a local Postgres. CI does the same. `next start` is no longer what is tested, because it is not what runs.
- The browser suite reaches both addresses: Chromium resolves `*.localhost` itself, and requests made from the test runner go to `127.0.0.1` with the address in the `Host` header.
- After each deploy, a smoke test runs against both live addresses: the home page, the notes list, every note and its `.md` copy, an unknown address (404), the redirects in the tables above, the `/studio` redirect to sign-in, and the security headers.

## Success criteria

1. Every browser test that passes today passes against the Worker build, locally and in CI, at its new address. A test whose expectation changes with the caching style, such as a cache header, is listed in the pull request with the reason.
2. A note published after a deploy is on every public page within five seconds, and its page draws on the first visit. An unknown address answers 404 at once.
3. An unpublish caught while the note's page is being rebuilt is gone within ten seconds, as now.
4. Text that takes too long or is nested too deep is refused as "too heavy" in the preview, the history and on publish, as today. No reader ever gets a page that fails.
5. Signed out, `blog.jacked.dev/studio` sends you to sign-in, and every action refuses.
6. `jacked.dev` serves the portfolio and `blog.jacked.dev` the blog, as the tables above set out. Every redirect in them happens in one step, with no loop, and so do `www.jacked.dev` and `http://`. Every response carries the headers listed in the studio spec's Security section.
7. Each address's sitemap lists only its own pages, and a note's canonical address is on `blog.jacked.dev`. The studio refuses a reserved address.
8. The session cookie is never sent to `jacked.dev`.
9. The owner enrols a passkey at `blog.jacked.dev`, and the setup token is removed afterwards.
10. A merge to `main` deploys with no manual step, and a failing check or migration stops it. A rollback to the previous version is tried once and takes under a minute.
11. Each Worker stays under 10 MiB compressed, the site's Worker carries none of the Markdown libraries, and public pages still load none of the editor's code.
12. On the live site, the studio saves within about a second of pausing, from the owner's own connection.

What must not change: the data model, the content and behaviour of every screen, and the behaviour the studio spec sets for its four modules.

## Boundaries (changes only)

- **Always:** count something as done only after it passes on the Workers runtime, not on `next start`. Keep migrations additive. Pipe secrets and connection strings straight from one tool to the next without printing them.
- **Ask first:** deleting or changing anything in the Cloudflare account that this project did not create, apart from the records of `jacked.dev` and `www.jacked.dev` named above; anything that costs money beyond Workers Paid; touching the Vercel project.
- **Never:** give the site the database owner role; put a token or connection string in the repository, a log or the chat; deploy from anywhere but CI, except the first deploy that sets up the account's resources, written down in the runbook.

## Decisions to record

- ADR-008: hosting on Cloudflare Workers with OpenNext, and why not vinext.
- ADR-009: two addresses from one Worker, routed by host in `next.config.ts`.
- ADR-001, ADR-003 and ADR-005 updated: the new mechanisms, the same behaviour.
- A runbook in `docs/` covering the account's resources, secrets, deploying, rolling back and restoring.

## Out of scope (deferred)

- **A preview deployment per pull request.** A preview version of a Worker shares the production Worker's bindings, so it would read and write production data. It needs its own Worker and a Neon branch.
- **Turning Cache Components back on** once the adapter supports it (opennextjs-cloudflare pull request 1318).
- **Backups** beyond Neon's restore window.
- **Images on R2**, already deferred in the studio spec.
- **An error-reporting service and uptime checks.**
- **Separate designs for the two addresses.** Both keep the Logbook design and share its header and footer.

## Answered questions

1. Cloudflare or Vercel: Cloudflare (2026-12-15).
2. `jacked.dev` without `www`: yes (2026-12-15).
3. Two addresses: `jacked.dev` for the portfolio, `blog.jacked.dev` for the blog and the studio (2026-12-15, corrected from `log.jacked.dev` the same day). Notes sit at the top of `blog.jacked.dev` (`/<address>`), not under `/notes`.
4. What the Vercel project serves: not answered. It is left untouched; only the DNS records move.

## Open questions

1. The portfolio still shows `[YOUR EMAIL]`, `[PDF]` and `[kg]`. They need values before `jacked.dev` moves, or the owner decides to launch with them hidden.
2. The wildcard record. Whoever runs the server it points to can get a certificate for any unnamed subdomain and, from there, set cookies for all of `jacked.dev`. The blog's cookies are host-only, so that cannot sign anyone in, but a planted cookie of the same name can sign the owner out or block a sign-in. The recommendation (security review of module 2) is to remove the wildcard, or point it at something the owner controls, and to add CAA records naming the certificate authorities Cloudflare uses. Either is a change to records this project did not create, so it waits for the owner.
