# Runbook

How the site runs on Cloudflare, and how to run it the same way locally. The decision behind it is ADR-008.

Sections marked "not set up yet" are filled in by the go-live tasks (`tasks/todo.md`, tasks 15–20).

## What runs where

| Piece | What it is | Name |
| --- | --- | --- |
| Site Worker | The Next.js app, built by `@opennextjs/cloudflare`. Serves `jacked.dev` and `blog.jacked.dev` | `jacked` |
| Drawing Worker | Turns a note's Markdown into an HTML tree. No address; only `jacked` can call it | `jacked-render` |
| Static files | The build's scripts, styles and fonts, served by Cloudflare without running the Worker. Headers in `public/_headers` | — |
| Page and data cache | The adapter's incremental cache | R2 bucket `jacked-cache` |
| Tag times | When each cache tag was last refreshed | D1 database `jacked-tags` |
| Background refreshes | The adapter's queue | Durable Object `DOQueueHandler` |
| Placement | Smart Placement: runs the site Worker near its back ends when that is faster | `wrangler.jsonc` |
| Database | Postgres on Neon, Singapore (`ap-southeast-1`) | Not set up yet |
| Database pooling | Hyperdrive, query caching off | Not set up yet |

### Bindings of the site Worker

| Binding | Points to | Used for |
| --- | --- | --- |
| `ASSETS` | `.open-next/assets` | Static files |
| `WORKER_SELF_REFERENCE` | `jacked` | The adapter refreshing pages in the background |
| `RENDER` | `jacked-render` | Drawing notes (`src/server/render/draw.ts`) |
| `NEXT_INC_CACHE_R2_BUCKET` | `jacked-cache` | Page and data cache |
| `NEXT_TAG_CACHE_D1` | `jacked-tags` | Tag times |
| `NEXT_CACHE_DO_QUEUE` | `DOQueueHandler` | Background refreshes |
| `HYPERDRIVE` | The Hyperdrive configuration | Postgres (`src/db/client.ts`) |

Their types are generated into `cloudflare-env.d.ts` by `pnpm cf:typegen`. CI fails if that file is out of date.

### Settings and secrets of the site Worker

| Name | Kind | What |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Build-time value | The portfolio's address, `https://jacked.dev`, without a trailing slash |
| `NEXT_PUBLIC_BLOG_URL` | Build-time value | The blog's address, `https://blog.jacked.dev`. The studio, its sign-in and the passkey are bound to it |
| `BETTER_AUTH_SECRET` | Secret | Signs session cookies |
| `STUDIO_SETUP_TOKEN` | Secret, temporary | Enrols the first passkey; deleted after enrolling |

Locally these come from the env file given to `pnpm cf:preview`, and `DATABASE_URL` in that file stands in for Hyperdrive.

## Running it locally

Needs Node 22, pnpm, and a Postgres 16 with a database for development and one for the browser tests. Wrangler runs the Workers runtime (workerd) itself; no Cloudflare account is needed.

```bash
cp .env.example .env.local
```

Fill in `.env.local` (the README says how), then:

```bash
pnpm db:migrate
```

```bash
pnpm cf:build
```

```bash
pnpm cf:preview
```

That serves both Workers at `http://localhost:8787`, with the same bindings as on Cloudflare: R2, D1 and the Durable Object are local copies kept in `.wrangler/`, and Hyperdrive points at `DATABASE_URL`. `cf:preview` creates the tag table and loads the build's cache entries before it starts.

`pnpm dev` is quicker for changing pages. It runs on Node, draws notes in process, and does not use the Cloudflare bindings.

### Checks

```bash
pnpm check
```

```bash
E2E_DATABASE_URL=postgres://user:password@localhost:5432/portfolio_e2e pnpm test:e2e
```

```bash
pnpm cf:size
```

`test:e2e` builds both Workers and runs them on the Workers runtime, as CI does. `cf:size` measures the last build against the 10 MiB limit of Workers Paid, and fails if the site's Worker contains any of the Markdown libraries, which belong in the drawing Worker only.

## Hyperdrive

Query caching must be off. With it on, Hyperdrive answers a repeated read from its cache for about a minute, and two of the site's checks are plain reads: the session lookup, so a signed-out or stolen cookie would keep working, and the sign-in limit's counter, which would count from stale numbers. Create the configuration with caching disabled (`--caching-disabled`, or `caching.disabled` in the API), and read it back to confirm.

The configuration holds the database password. Send it on stdin or in an API request body, never on a command line, where it lands in the shell's history and the process list.

Not set up yet (task 16).

## The database role

The site connects as `jacked_app`, a role that can read and write rows and cannot change tables. Neon's own roles get broad rights, so this one is made with SQL: `scripts/db-app-role.sql`. Hyperdrive pools in transaction mode and drops per-session settings, so the 10-second statement limit is set on the role, not the connection.

Run it as the owner role, the one that applies the migrations, after the migrations:

```bash
DATABASE_URL="<owner connection string>" pnpm db:app-role --check
```

It creates the role if it is missing and sets its grants exactly, taking back anything granted beyond them, so it is safe to run again. With `--check` it then gives the role a new password, connects as it, and prints a pass or fail line for each thing the role may and may not do; anything but a full pass exits with an error. The password is made on this machine and reaches Postgres only as a SCRAM verifier. It is never printed, and after a check it is forgotten: the role's working password is the one Hyperdrive holds (task 16).

Every check runs in a transaction that is rolled back, so a role with too many rights still changes nothing.

Not set up on Neon yet (task 16).

## Before the studio is used

The rate limit on sign-in keys on the client address in `cf-connecting-ip`. Cloudflare's documentation does not say outright that a visitor cannot set that header on a request that reaches a Worker. On the live site, send eleven sign-in attempts from one machine, each with a different forged `cf-connecting-ip`; they must end in a 429. If they do not, stop: the limit can be walked around, and the owner decides what happens next (task 17).

## The cache in R2

Each build writes its entries under its own build ID, and a note's drawing is kept under its address and version. Nothing deletes old ones, so the bucket needs a lifecycle rule that removes objects some weeks old; a live entry is rewritten when it is next needed. Not set up yet (task 16).

A tag refresh that fails to reach D1 is not reported back to the studio: the action still says the note was unpublished. The 5-minute lifetime of every list bounds how long the note can still be served.

## Logs

Workers Logs keep every request (`wrangler.jsonc`, `observability`). After the first deploy, check that a studio request's log does not keep its `cookie` header, which carries the session (task 17).

`failed to get redirect response` can appear when a server action that redirects is sent without the browser's own navigation headers, for example by a script replaying it. The framework then tries to fetch the redirect's target from the site's own address. If that fails, it sends a plain redirect instead, which is still correct. The browser tests see it once, from the test that replays an action signed out; the studio's own sign-in and actions do not take that path.

## The smoke test

After a deploy, check each live address:

```bash
NEXT_PUBLIC_SITE_URL=https://jacked.dev NEXT_PUBLIC_BLOG_URL=https://blog.jacked.dev pnpm smoke https://blog.jacked.dev
```

It sends only GET requests and follows no redirects. On the blog it checks:
- the home page and the security headers;
- robots.txt, the sitemap and the feed;
- the newest note, its canonical address, its Markdown copy and its old address;
- an unknown address answers 404;
- a signed-out visit to the studio goes to sign-in.

On the portfolio it checks the home page, robots.txt, `llms.txt`, and the one-step redirects to the blog and from `www`. On an https address it also checks that `http://` redirects to `https://`. Each check prints a pass or fail line, and any failure exits with an error.

The browser tests run it against the local build (`e2e/smoke.spec.ts`), so a smoke test that drifts from the site fails there first.

## Deploying

Every push to `main` deploys, once the checks and browser tests in the same run have passed (`.github/workflows/ci.yml`, job `deploy`). One deploy runs at a time, and a deploy that has started is never cancelled; a newer push waits for it. The job runs `pnpm cf:deploy`, which:

1. Refuses if a Wrangler config still has a placeholder ID or no `account_id`.
2. Applies the migrations as the owner role. If one fails, nothing is deployed. Migrations only add, so the Workers already live keep working against the newer schema.
3. Builds.
4. Deploys the drawing Worker, because the site's Worker binds to it.
5. Deploys the site's Worker through the adapter, which first fills the remote cache: the tag table in D1 and the prebuilt pages in R2.
6. Runs the smoke test on each address in `SMOKE_ADDRESSES`. Until `jacked.dev` moves to the Worker (task 19), that is the blog alone.

`pnpm cf:deploy --dry-run` does the same up to Wrangler, which checks both Workers without uploading them, and skips the smoke test. It still applies the migrations to whatever `DATABASE_URL` points at, so point it at a local database.

GitHub needs two Actions secrets, which the owner adds in the repository's settings (Settings → Secrets and variables → Actions):

| Secret | What it is |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | The CI token: deploy rights on the two Workers and the cache, nothing on DNS (task 18) |
| `DATABASE_OWNER_URL` | Neon's connection string for the owner role, used only to apply migrations |

## First deploy

Not done yet (task 17). Nothing exists on Cloudflare before it, so the resources are made once, by hand, and this is the only deploy that does not come from CI:

1. Create the R2 bucket `jacked-cache` and the D1 database `jacked-tags`, and put the D1 ID and the account ID in `wrangler.jsonc` (and the account ID in `workers/render/wrangler.jsonc`). Neither is a secret.
2. Create the Hyperdrive configuration and put its ID in `wrangler.jsonc` (task 16).
3. Set the site Worker's secrets: `BETTER_AUTH_SECRET`, and `STUDIO_SETUP_TOKEN` until the passkey is enrolled (task 20).
4. Run `pnpm cf:deploy` with `SMOKE_ADDRESSES=https://blog.jacked.dev`, then attach `blog.jacked.dev` to the Worker as a Custom Domain, and run the smoke test again.

## Rolling back

Not set up yet (task 18).
