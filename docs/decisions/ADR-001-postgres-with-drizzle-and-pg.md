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
