# Tasks: Cloudflare hosting at two addresses

Plan: `tasks/plan.md`. Spec: `spec/SPEC-cloudflare-hosting.md`.

Every task also meets the standing bar: `pnpm check` passes, nothing else regressed, the behaviour was run for real, and the documents it affects are updated. Logic is tested first and seen to fail. From task 8 on, "the browser tests pass" means on the Workers runtime. Before task 8, a task that cannot run there yet is checked with `next start`, and says so.

---

# Module 1: `cf-runtime`

## Task 1: Prove the four unknowns on the Workers runtime

**Description:** In a scratch copy, not on the branch, answer the four questions the plan rests on. (a) With Cache Components off, does a page drawn on request answer on `wrangler dev`, does an unknown address answer 404, and does `revalidateTag` from a server action reach cached data within seconds? (b) Does the adapter honour a rewrite and a redirect that match on the host, and does `wrangler dev` keep the host of a request to `blog.localhost`? (c) Over a service binding to a second Worker that spins, does the caller's timer fire on time, and what does local `wrangler dev` do with `limits.cpu_ms`? (d) Does Chromium reach `blog.localhost`, and does Playwright's request client accept a `Host` header sent to `127.0.0.1`? Record the answers in a "Findings" section of `tasks/plan.md`.

**Acceptance criteria:**
- [x] Each of (a)–(d) has a yes or no, with the command and output that showed it
- [x] Any "no" has a fallback chosen from the plan's risks table, or the work stops and the owner is asked

**Verification:**
- [x] Manual: the findings are reproducible from the commands recorded

**Dependencies:** None

**Files likely touched:**
- `tasks/plan.md`

**Estimated scope:** Small (the scratch code is thrown away)

## Task 2: Build the site's Worker

**Description:** Add the adapter and Wrangler, a `wrangler.jsonc` for the Worker `jacked`, the adapter's config, and the commands to build, run and measure it. The Worker has Node.js compatibility, Smart Placement and Workers Logs on, `workers.dev` and preview addresses off, and bindings for R2, D1, the Durable Object queue, its own service and Hyperdrive, each with a local stand-in.

**Acceptance criteria:**
- [ ] `pnpm cf:build` succeeds from a clean checkout
- [ ] `pnpm cf:size` prints each Worker's compressed size and fails above 10 MiB
- [ ] `pnpm cf:preview` serves the home page on the Workers runtime

**Verification:**
- [ ] `pnpm cf:build && pnpm cf:size`
- [ ] Manual: home page at the local Worker's address

**Dependencies:** Task 1

**Files likely touched:**
- `package.json`, `pnpm-lock.yaml`
- `wrangler.jsonc`, `open-next.config.ts`
- `scripts/cf-size.ts`
- `.gitignore`, `.dev.vars.example`

**Estimated scope:** Medium

## Task 3: Open the database connection per request

**Description:** The app's database handle belongs to one request. On the Workers runtime it comes from the Hyperdrive binding, elsewhere from `DATABASE_URL`. The data functions keep taking a `Database` handle and do not change. The Node commands (`db:migrate`, `db:seed`, `studio:reset`) keep their own connection. Update ADR-001.

**Acceptance criteria:**
- [ ] No module keeps a pool, client or connection between requests: a test shows two requests get two clients
- [ ] After 50 requests to the local Worker, Postgres shows no connections left open by the app
- [ ] The sign-in service answers on the Workers runtime

**Verification:**
- [ ] Tests pass: `pnpm vitest run src/db`
- [ ] Manual: `pg_stat_activity` after a burst of requests on `cf:preview`

**Dependencies:** Task 2

**Files likely touched:**
- `src/db/client.ts`, `src/db/client.test.ts`
- `src/server/env.ts`
- `docs/decisions/ADR-001-postgres-with-drizzle-and-pg.md`

**Estimated scope:** Medium

## Task 4: Public caching without Cache Components

**Description:** Turn off Cache Components and Partial Prefetching, and remove `'use cache'`, `cacheTag`, `cacheLife`, `ensureStatic` and `instant` in the same change, because the build fails with any of them left. The public reads (published notes, one note, a moved address, a note's drawn content) move to `unstable_cache` with the `notes` tag and a 300-second lifetime. Pages that show notes are drawn per request, so the build reads no database. The studio's actions keep `updateTag("notes")` and the later refresh. Update ADR-003.

**Acceptance criteria:**
- [ ] `pnpm build` succeeds with no `DATABASE_URL` set
- [ ] A publish, unpublish or move shows on every public page within five seconds, and an unknown address answers 404 (browser tests on `next start`)
- [ ] Each public read is cached under the `notes` tag with a 300-second lifetime (unit test)

**Verification:**
- [ ] Tests pass: `pnpm vitest run src/server/notes`
- [ ] Browser tests on `next start`: `public`, `publish`, `publish-race`, `numbering`
- [ ] `env -u DATABASE_URL pnpm build`

**Dependencies:** Task 3

**Files likely touched:**
- `next.config.ts`
- `src/server/notes/public.ts`, a new `src/server/notes/public.test.ts`
- `src/app/page.tsx`, `src/app/notes/page.tsx`, `src/app/notes/[slug]/page.tsx`, `src/components/site-footer.tsx`
- The studio segments that set `instant`
- `docs/decisions/ADR-003-tag-caching-for-public-pages.md`

**Estimated scope:** Large. It is one switch: every part has to change together for the build to pass. The edits in each file are small.

## Task 5: Studio guard without `proxy.ts`

**Description:** Remove `src/proxy.ts`. With no prebuilt shell, the guarded layout's own check now redirects before any page is sent. Every action keeps its own check.

**Acceptance criteria:**
- [ ] Signed out, a request for `/studio` or a note in the studio gets a redirect to sign-in, never a 200 with a page
- [ ] Signed out, every studio action refuses (existing tests)

**Verification:**
- [ ] Browser tests on `next start`: `studio`
- [ ] Tests pass: `pnpm vitest run src/app/studio`

**Dependencies:** Task 4

**Files likely touched:**
- `src/proxy.ts` (deleted)
- `src/app/studio/(guarded)/layout.tsx`
- `e2e/studio.spec.ts`

**Estimated scope:** Small

## Task 6: The drawing Worker

**Description:** Split the renderer into Markdown-to-tree and tree-to-page. Add the Worker `jacked-render` that runs Markdown-to-tree behind an RPC method and answers with the tree, or with a refusal for nesting too deep. It has no address, and a CPU limit of 5 seconds. Tests and `pnpm dev` keep drawing in process, with the existing `node:vm` limit in a file only Node loads.

**Acceptance criteria:**
- [ ] For every case in the existing renderer tests, the tree turned into a page matches today's output
- [ ] The drawing Worker builds, is under 10 MiB, and answers a sample note through a binding on `wrangler dev`
- [ ] Nesting deeper than 100 levels comes back as a refusal, not an error

**Verification:**
- [ ] Tests pass: `pnpm vitest run src/lib`
- [ ] `pnpm cf:build && pnpm cf:size`

**Dependencies:** Task 2

**Files likely touched:**
- `src/lib/markdown-tree.ts`, `src/lib/markdown.tsx`, `src/lib/markdown.test.tsx`
- `src/lib/markdown-inline.ts`
- `workers/render/src/index.ts`, `workers/render/wrangler.jsonc`

**Estimated scope:** Medium

## Task 7: The site's Worker asks the drawing Worker and keeps the time

**Description:** One function draws a note for the site. With the binding present it calls the drawing Worker and measures how long the call took; past 4 seconds, or 2 when publishing, it answers "too heavy" whether or not the drawing finished. Without the binding it draws in process outside production, and refuses in production. The public note page and the studio's preview, history and publish all go through it. Update ADR-005.

**Acceptance criteria:**
- [ ] With a fake binding: an answer slower than the limit is "too heavy", so is a refusal and an error that arrives after the limit, a quick error is "could not", and a production build without the binding refuses (unit tests)
- [ ] The built site Worker contains none of the Markdown libraries (`cf:size` checks)
- [ ] On `wrangler dev`, a published note draws and the preview of text nested too deep says "too heavy"

**Verification:**
- [ ] Tests pass: `pnpm vitest run src/server/render src/server/notes src/app/studio`
- [ ] Manual on `cf:preview`: a note page and the preview

**Dependencies:** Tasks 4, 6

**Files likely touched:**
- `src/server/render/draw.ts`, `src/server/render/draw.test.ts`
- `src/server/notes/public.ts`, `src/server/notes/studio-render.ts`
- `scripts/cf-size.ts`
- `docs/decisions/ADR-005-a-time-limit-on-rendering.md`

**Estimated scope:** Medium

## Checkpoint: after tasks 1–7

- [ ] `pnpm check` passes, and every browser test passes on `next start`
- [ ] On `cf:preview`, by hand: home page, notes list, a note, an unknown address, sign-in

## Task 8: The browser suite runs on the Workers runtime

**Description:** The browser tests build both Workers and run them with `wrangler dev`, against the end-to-end database through a local Hyperdrive. CI does the same and runs `cf:size`. `next start` is no longer used by the suite. List every test whose expectation changed, with the reason.

**Acceptance criteria:**
- [ ] Every browser test passes on the Workers runtime locally, including `publish-race`
- [ ] CI runs the same suite on the Workers runtime and passes
- [ ] The pull request lists each changed expectation and why

**Verification:**
- [ ] `pnpm test:e2e`
- [ ] CI run on the branch

**Dependencies:** Tasks 5, 7

**Files likely touched:**
- `playwright.config.ts`, `e2e/prepare.ts`
- `.github/workflows/ci.yml`
- `package.json`

**Estimated scope:** Medium

## Task 9: Record the hosting decision

**Description:** Write ADR-008 (Workers with OpenNext, and why not vinext or Vercel). Update the README's commands and local setup, and start `docs/runbook.md` with the local commands and the bindings.

**Acceptance criteria:**
- [ ] ADR-008 states the decision, the trial's evidence and the alternatives
- [ ] A new checkout can run `cf:preview` and the browser tests by following the README alone

**Verification:**
- [ ] Manual: follow the README in a fresh worktree

**Dependencies:** Task 8

**Files likely touched:**
- `docs/decisions/ADR-008-hosting-on-cloudflare-workers.md`
- `README.md`, `docs/runbook.md`

**Estimated scope:** Small

## Checkpoint: Module 1

- [ ] Code and security reviews done, required findings fixed
- [ ] Pull request opened, CI green

---

# Module 2: `two-addresses`

## Task 10: Addresses in one place, and reserved addresses

**Description:** Add `NEXT_PUBLIC_BLOG_URL`, and one module that builds every address: the portfolio's, the blog's, a note's, a note's Markdown copy. The studio refuses a note address that is the name of a top-level route.

**Acceptance criteria:**
- [ ] The address module gives the right answers for the local and the production origins (unit tests)
- [ ] The settings check refuses a missing blog origin, one with a path, and one equal to the portfolio's
- [ ] Creating or moving a note to the name of any top-level route folder is refused; the test reads the folders

**Verification:**
- [ ] Tests pass: `pnpm vitest run src/lib src/server`

**Dependencies:** Module 1

**Files likely touched:**
- `src/lib/addresses.ts`, `src/lib/addresses.test.ts`
- `src/server/env.ts`, `content/site.ts`, `.env.example`
- `src/server/notes/slug.ts`, `src/server/notes/slug.test.ts`

**Estimated scope:** Medium

## Task 11: Route by host

**Description:** In `next.config.ts`, map each row of the spec's two address tables to a route with host-matching redirects and rewrites, including `www` to the portfolio. Each address gets its own `robots.txt` and `sitemap.xml`. Write ADR-009.

**Acceptance criteria:**
- [ ] Every row of both tables is a browser test on `localhost`, `blog.localhost` and `www.localhost`, and passes
- [ ] Each redirect is a single permanent redirect, and its target never depends on the request
- [ ] No page or route reads the request's host

**Verification:**
- [ ] `pnpm test:e2e e2e/addresses.spec.ts`
- [ ] A test that fails if `src/app` reads the `host` header

**Dependencies:** Task 10

**Files likely touched:**
- `next.config.ts`
- `src/app/robots.ts`, `src/app/sitemap.ts` (one per address)
- `e2e/addresses.spec.ts`, `e2e/data.ts`
- `docs/decisions/ADR-009-two-addresses-one-worker.md`

**Estimated scope:** Medium

## Task 12: Public pages link to the right address

**Description:** The home page, notes list, note page, "not found" page, header, footer, note rows and work log take every address from the address module. A note's canonical address is on the blog. A moved note redirects to its new address on the blog. The public browser tests move to the new addresses.

**Acceptance criteria:**
- [ ] No file outside the address module writes a note's path (a test checks)
- [ ] From the portfolio, every note link opens the note on the blog in one step
- [ ] A moved note redirects once to its new address on the blog

**Verification:**
- [ ] `pnpm test:e2e e2e/public.spec.ts e2e/return.spec.ts e2e/a11y.spec.ts`

**Dependencies:** Task 11

**Files likely touched:**
- `src/app/page.tsx`, `src/app/notes/page.tsx`, `src/app/notes/[slug]/page.tsx`, `src/app/not-found.tsx`, `src/app/layout.tsx`
- `src/components/site-header.tsx`, `src/components/site-footer.tsx`, `src/components/note-row.tsx`, `src/components/work-log.tsx`
- `e2e/public.spec.ts`

**Estimated scope:** Large. The change in each file is a one-line swap to the address module.

## Task 13: Feed, Markdown copies, `llms.txt` and the studio's links

**Description:** The feed, `llms.txt` and the Markdown copies use the blog's addresses, and the studio's "view" links and publish bar point at the note's address on the blog. The studio's browser tests move to the new addresses.

**Acceptance criteria:**
- [ ] Every address in the feed and `llms.txt` is on the blog, and each resolves (browser test)
- [ ] `blog.jacked.dev/<address>.md` answers the Markdown copy
- [ ] Every studio browser test passes at its new address

**Verification:**
- [ ] `pnpm test:e2e`

**Dependencies:** Task 12

**Files likely touched:**
- `src/app/feed.xml/route.ts`, `src/app/llms.txt/route.ts`, `src/app/md/[file]/route.ts`
- `src/components/studio/publish-bar.tsx`, `src/components/studio/note-list.tsx`
- `e2e/*.spec.ts` that open the studio

**Estimated scope:** Medium

## Task 14: The studio and sign-in on the blog's address

**Description:** The sign-in service's base address, trusted origin and passkey binding move to the blog. Its cookies stay host-only. Update ADR-004.

**Acceptance criteria:**
- [ ] Enrolment and sign-in with a passkey work at `blog.localhost` (browser test with a virtual authenticator)
- [ ] After sign-in, requests to `localhost` carry no session cookie
- [ ] A sign-in attempt from the portfolio's origin is refused

**Verification:**
- [ ] `pnpm test:e2e e2e/auth.setup.ts e2e/studio.spec.ts`
- [ ] Tests pass: `pnpm vitest run src/server/auth`

**Dependencies:** Task 13

**Files likely touched:**
- `src/server/auth/auth.ts`, `src/server/auth/instance.ts`
- `e2e/auth.setup.ts`, `e2e/studio.spec.ts`
- `docs/decisions/ADR-004-passkey-only-sign-in.md`

**Estimated scope:** Medium

## Checkpoint: Module 2

- [ ] Code, security and accessibility reviews done, required findings fixed
- [ ] Pull request opened, CI green

---

# Module 3: `go-live`

## Task 15: Accounts and access (owner)

**Description:** The owner moves the Cloudflare account to Workers Paid, creates a Cloudflare API token for setting up, and a Neon API key, and enters each in the secure form this session opens. The setup token needs, for the account: Workers Scripts, Workers R2 Storage, D1 and Hyperdrive (edit), Account Settings (read); for the `jacked.dev` zone only: Zone (read), DNS, Workers Routes and Zone Settings (edit).

**Acceptance criteria:**
- [ ] The token reads the account and the `jacked.dev` zone, and the account shows Workers Paid
- [ ] The Neon key lists the owner's projects
- [ ] Nothing has been created yet

**Verification:**
- [ ] Read-only API calls to Cloudflare and Neon

**Dependencies:** Module 2

**Files likely touched:** None

**Estimated scope:** Extra small (owner's part)

## Task 16: The database on Neon

**Description:** Create the Neon project in AWS Singapore on Postgres 16, apply the migrations as the owner role, and create `jacked_app` with SQL, with rights to read and write rows and nothing else, now and for tables added later. Create the Hyperdrive configuration for `jacked_app` against Neon's direct endpoint, with query caching off. The app role's password goes from generation into Hyperdrive without being printed.

**Acceptance criteria:**
- [ ] Migrations are applied, and running them again changes nothing
- [ ] As `jacked_app`, reading and writing rows works, and creating, altering, dropping or truncating a table is refused
- [ ] The Hyperdrive configuration exists with caching off (read back from the API)

**Verification:**
- [ ] A script runs the allowed and refused statements as `jacked_app` and prints only pass or fail
- [ ] API read-back of the Hyperdrive configuration

**Dependencies:** Task 15

**Files likely touched:**
- `scripts/db-app-role.sql`
- `wrangler.jsonc` (the Hyperdrive ID, which is not a secret)
- `docs/runbook.md`

**Estimated scope:** Medium

## Task 17: Cloudflare resources, and the blog live at `blog.jacked.dev`

**Description:** Create the R2 bucket and the D1 database, set the Worker secrets, and make the one deploy from outside CI: the drawing Worker, then the site's Worker with `blog.jacked.dev` attached as a Custom Domain. Add the smoke test and run it against the blog. Record every step in the runbook.

**Acceptance criteria:**
- [ ] The smoke test passes against `https://blog.jacked.dev`
- [ ] The `workers.dev` address answers nothing, the drawing Worker has no address, and its CPU limit reads back as 5 seconds
- [ ] A deliberately slow text in the live studio's preview is answered "too heavy", or, if it ends the request instead, the owner is asked (spec, "Markdown time limit")
- [ ] A request shows up in Workers Logs as the app's JSON line

**Verification:**
- [ ] `pnpm smoke https://blog.jacked.dev`
- [ ] API read-back of both Workers' settings

**Dependencies:** Task 16

**Files likely touched:**
- `wrangler.jsonc`, `workers/render/wrangler.jsonc`
- `scripts/smoke.ts`
- `docs/runbook.md`

**Estimated scope:** Medium

## Task 18: Deploy from CI

**Description:** Add a deploy job that runs on every push to `main` after the checks and browser tests: apply migrations, build, deploy the drawing Worker then the site's Worker, run the smoke test. One deploy at a time, never cancelled midway. The owner creates the CI token and adds it, with the owner role's connection string, as Actions secrets. Try one rollback and time it.

**Acceptance criteria:**
- [ ] A merge to `main` deploys with no manual step, and the smoke test passes
- [ ] The deploy cannot start unless the checks passed, and stops at a failing migration before anything is deployed
- [ ] A rollback to the previous version takes under a minute, and the time is recorded

**Verification:**
- [ ] The first deploy run on `main`
- [ ] The job's dependencies in the workflow, and the deploy script run locally with a failing migration
- [ ] `wrangler rollback`, timed, then deploy forward again

**Dependencies:** Task 17

**Files likely touched:**
- `.github/workflows/ci.yml`
- `package.json`
- `docs/runbook.md`

**Estimated scope:** Medium

## Task 19: Move `jacked.dev` and `www.jacked.dev`

**Description:** Once the placeholders are settled, replace the A records of `jacked.dev` and `www.jacked.dev` with Custom Domains of the Worker, turn on "Always Use HTTPS", and run the smoke test on both addresses. No other record changes, and the Vercel project is left alone.

**Acceptance criteria:**
- [ ] The smoke test passes on both addresses
- [ ] `www.jacked.dev` and `http://` each redirect once, with no loop
- [ ] The zone's other records are unchanged (compared before and after)

**Verification:**
- [ ] `pnpm smoke https://jacked.dev`
- [ ] DNS record list before and after

**Dependencies:** Task 18, and the open question on placeholders

**Files likely touched:**
- `wrangler.jsonc`
- `docs/runbook.md`

**Estimated scope:** Small

## Task 20: The owner's passkey, and launch checks

**Description:** The owner sets the studio's setup token in Cloudflare, enrols a passkey at `blog.jacked.dev/studio/setup`, removes the token, and deletes the Cloudflare setup token. Then check the criteria that only the live site can show, fold the outcome into `spec/SPEC-studio.md`, and replace the README's "Before going live" with the runbook.

**Acceptance criteria:**
- [ ] The owner signs in to the live studio, and the setup page refuses afterwards
- [ ] On the live site: a publish shows within five seconds, a caught unpublish is gone within ten, and a save completes within about a second of pausing
- [ ] Success criteria 1–12 each have a recorded result

**Verification:**
- [ ] Manual with the owner
- [ ] Timings recorded in the pull request

**Dependencies:** Task 19

**Files likely touched:**
- `spec/SPEC-cloudflare-hosting.md`, `spec/SPEC-studio.md`
- `README.md`, `docs/runbook.md`

**Estimated scope:** Medium

## Checkpoint: Launch

- [ ] Security review of the live configuration, findings fixed
- [ ] Pull request opened, CI green, deployed
