# ADR-001: Postgres through Drizzle and `pg`

Status: accepted

Date: 2026-12-11

## Context

Notes move from Markdown files into a database so they can be written and published from the browser. The site is hosted on Vercel and the database on Neon. The owner's other projects already run Postgres on Neon with Drizzle.

## Decision

Use Postgres, with `drizzle-orm` for queries and `drizzle-kit` for migrations, and connect with the `pg` driver through `DATABASE_URL`.

Every data function takes a `Database` handle as its first argument. The app passes a `pg` pool. Tests pass PGlite, a Postgres that runs in memory, with the real migrations applied. Only files in `src/db/` may import a driver, and a lint rule enforces that.

## Alternatives considered

- **Neon's HTTP driver.** One request per query suits serverless functions, but it has no interactive transactions, and publishing needs one. It also ties the code to one host.
- **Prisma.** Already ruled out for this project in favour of Drizzle.
- **An embedded database for development.** It would add a second code path that production never runs. Development uses a Neon branch or a local Postgres.
- **Mocking the database in tests.** A mocked transaction proves nothing about constraints. PGlite runs the same SQL in under two seconds per test file.

## Consequences

- `pnpm dev` and `pnpm build` need a reachable `DATABASE_URL`.
- PGlite and Postgres can disagree at the edges, so the browser tests and CI run on Postgres 16.
- PGlite has one connection, so it cannot race two writers. The locks that guard entry numbers and addresses are tested on Postgres 16 in `e2e/numbering.spec.ts`.
- Behaviour on Neon itself (TLS, pooling, cold starts) is unverified until the first deploy.

## Update, 2026-12-15: connections on Cloudflare Workers

The site moved to Cloudflare Workers (ADR-008), where a connection may only be used by the request that opened it. A pool kept for the process failed there with "This promise was created by a request that has since ended".

- **On Workers, one pool per request, through Hyperdrive.** `getDb()` keeps the pool on the request's execution context (`perRequest` in `src/server/runtime.ts`), so a page, a server action and a route handler in one request share it, and the next request gets a new one. The sign-in service holds a database handle, so it is built per request too. Under Node (`next dev`, `next build`, the scripts), one pool per process is kept as before.
- **The pool sends no per-session settings.** Hyperdrive pools in transaction mode and does not support them. `statement_timeout` moves onto the database role (`ALTER ROLE … SET statement_timeout`, in the runbook), and the client gives up on a query after 10 seconds (`query_timeout`).
- **The pool never closes a connection, and starts no idle timer.** Hyperdrive's documentation says the runtime cleans up a request's connections when it ends. Closing after each use (`maxUses: 1`, as the adapter's example does) made `pg-cloudflare` 1.4.1 log "This socket has been closed." for every connection. It still logs that once per request when the runtime closes the sockets, so that exact error is not reported; every other error on an idle connection is.
- Transactions and the transaction-level advisory locks the publishing code takes are supported by Hyperdrive.

Checked on the local Workers runtime: 50 parallel sign-in requests that read and write the database left no connection open and logged no error.
