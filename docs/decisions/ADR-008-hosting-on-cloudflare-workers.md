# ADR-008: Hosting on Cloudflare Workers with OpenNext

Status: accepted

Date: 2026-12-15

## Context

The studio spec planned Vercel. On 2026-12-15 the owner chose Cloudflare, because `jacked.dev` and its DNS are already there, and chose two addresses: the portfolio at `jacked.dev` and the notes and studio at `blog.jacked.dev` (`spec/SPEC-cloudflare-hosting.md`).

The app at that point (`9feaace`) was built around Next.js 16's Cache Components: public reads were `'use cache'` functions, note pages were prebuilt, `proxy.ts` guarded the studio, a `pg` pool lived for the life of the process, and Markdown was drawn inside `node:vm` with a timeout. Workers run none of these as they were.

## Decision

Run the app on Cloudflare Workers, built by `@opennextjs/cloudflare` from Next.js's own build output, as two Workers:

- **`jacked`**, the site. It serves both addresses, from static assets for the build's files and from the Worker for everything else. Its page and data cache is the adapter's: entries in R2, tag times in D1, background refreshes in a Durable Object. It reaches Postgres on Neon through Hyperdrive.
- **`jacked-render`**, the drawing Worker. It turns a note's Markdown into an HTML tree and has no address; only the site's Worker can call it, through a service binding.

To get there:

1. **Cache Components are off.** Public reads use `unstable_cache` with the same tag (`notes`) and lifetime (5 minutes), and every public page is drawn per request from that cached data. Publishing still refreshes the tag from the action and once more six seconds later (ADR-003, ADR-007, both updated).
2. **One database connection per request.** A Worker may not use I/O that another request started, so the client is made for each request and left to the runtime to close (ADR-001, updated).
3. **The drawing Worker keeps the time limit.** `node:vm` does not exist on Workers, and a Worker's clock stands still while its own code runs, so a drawing cannot time itself. A call through a service binding counts as waiting, so the site's Worker measures the call and answers "too heavy" past the limit. A runaway drawing is ended by the drawing Worker's own CPU limit (ADR-005, updated).
4. **`proxy.ts` is gone.** It existed because a prebuilt shell answered 200 before the studio's own check ran. With every studio page drawn per request, the guarded layout and each action are enough (ADR-004, updated).
5. **The build is hermetic.** It reads no database and draws no Markdown, so CI needs no database credentials to build and a deploy never depends on the database being up.

## Evidence

A trial build of `9feaace` on the Workers runtime locally (`wrangler dev`) recorded in the spec's "What a trial build showed":

- It built, at 4.9 MB compressed, with the adapter warning that Cache Components "are not fully supported on Cloudflare yet" and that its `proxy.ts` support is experimental.
- Pages drawn on request hung until the runtime cancelled them after 30 seconds, which is every note published after a deploy and every "not found".
- The process-wide pool failed with "This promise was created by a request that has since ended".
- `node:vm` failed with "The runInThisContext method is not implemented".
- `/studio` and `/studio/sign-in` answered 500.

A second trial (task 1, recorded in `tasks/plan.md`, "Findings") showed that with Cache Components off, pages drawn on request answer in 20–90 ms, an unknown address answers 404, and a tag refreshed from a server action shows on the next request. It also showed that the caller of a service binding cannot interrupt the callee (both run on one thread) but can measure the call afterwards.

After the changes, on `wrangler dev`: all 107 browser tests pass, including the unpublish race. The site's Worker is 2.14 MiB compressed and carries no Markdown library; the drawing Worker is 0.30 MiB. `pnpm cf:size` checks both on every CI run.

## Alternatives considered

**Vercel.** The tested code would have run as it was, at no cost. Rejected by the owner, who wants hosting where the domain and DNS already are. It stays the fallback if Workers cannot meet the spec; the code changes above would run on Vercel too.

**vinext**, Cloudflare's reimplementation of Next.js on Vite. It produces smaller Workers, but it reimplements the framework rather than running its build, and says of itself that "full `cacheComponents` behavior is still incomplete. Cache profiles, tags … do not yet match Next.js in every case." The app depends on tags behaving exactly as Next.js documents them, and its tests were written against Next.js.

**Keeping Cache Components and waiting for the adapter.** The adapter's open work on them had no release date, and the launch would have waited on it.

**Drawing Markdown in the site's Worker under its own CPU limit.** A runaway note would then end the whole page request, including for the owner in the studio, with a generic error. A separate Worker fails alone, and the site can say why.

## Consequences

- **Cost.** Workers Paid at $5 a month, for the 10 MiB size limit and for CPU time beyond 10 ms a request.
- **Each page view draws the page.** Data comes from the cache, but the HTML is built per request. That costs a few milliseconds of CPU, and leaves one cache to refresh on publish instead of two.
- **`next start` can no longer draw a note.** A production build on Node has no drawing Worker and refuses, so the browser tests run on the Workers runtime (`wrangler dev`), here and in CI. `pnpm dev` still draws in process.
- **Static files are served by Cloudflare, past `next.config.ts`.** Their headers come from `public/_headers`: the hashed build files are kept for a year, and every static file carries `nosniff` and HSTS.
- **The client address for rate limits comes from `cf-connecting-ip`.** Cloudflare's documentation does not say outright that a visitor cannot set it on a request that reaches a Worker, so the live site is checked before the studio is used (task 17).
- **Placement.** Smart Placement runs the site's Worker near its back ends when that is faster, since a studio request makes several queries in a row. It only moves the fetch handler; the call to the drawing Worker runs wherever the site's Worker does. The effect is measured after the first deploy (task 17).
- **More moving parts to deploy.** An R2 bucket, a D1 database, a Hyperdrive configuration and two Workers, in an order the runbook gives (`docs/runbook.md`).
- **Revisit** when the adapter supports Cache Components fully, which would bring back prebuilt pages.
