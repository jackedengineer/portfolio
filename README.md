# jackedengineer

The portfolio and notes site. Next.js 16, React 19, Tailwind CSS 4, TypeScript.

```bash
pnpm install
```

```bash
pnpm dev
```

```bash
pnpm check
```

`pnpm build` makes the production build. It reads the database, so it needs `DATABASE_URL` too.

## Where things are

| What | Where |
| --- | --- |
| Your name, links, lifts and the four projects | `content/site.ts` |
| Notes | The Postgres database at `DATABASE_URL` |
| Sample notes for local work | `content/samples/`, loaded by `pnpm db:seed` |
| Tables and migrations | `src/db/schema.ts`, `drizzle/` |
| Every read and write of notes | `src/server/notes/` |
| Colours, typefaces and motion (the whole look) | `src/styles/theme.css` |
| Pages | `src/app/` |
| Markdown rendering | `src/lib/markdown.tsx` |
| The spec, the plan and the decisions behind them | `spec/`, `tasks/`, `docs/decisions/` |

## The database

`pnpm dev` and `pnpm build` need a Postgres. Put its address in `.env.local`:

```bash
echo 'DATABASE_URL=postgres://user:password@host:5432/database' > .env.local
```

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

`pnpm db:migrate` creates or updates the tables. `pnpm db:seed` loads the four sample notes; it is safe to run twice and refuses to run in production.

## Tests

`pnpm check` runs the linter, the type checker, and the unit and integration tests. The integration tests run the real migrations on a Postgres that lives in memory, so they need no database server.

The browser tests run the production build against a real Postgres:

```bash
E2E_DATABASE_URL=postgres://user:password@localhost:5432/portfolio_e2e pnpm test:e2e
```

That command empties the database it is given, so it refuses any database whose name does not contain `e2e` or `test`.

## What a note can contain

Notes are Markdown. Three extra blocks are available:

```md
:::tldr
Two or three sentences that give the answer.
:::

:::callout
Something the reader should not miss.
:::

:::aside
a short handwritten margin note, placed beside the paragraph above it
:::
```

Nothing in a note is ever run, and raw HTML is dropped.

Each published note is also served as plain Markdown at `/notes/<address>.md`, and listed in `/feed.xml`, `/sitemap.xml` and `/llms.txt`.

The studio for writing notes in the browser is being built. Until it lands, the sample notes are the only way in.

## Before going live

- Set `NEXT_PUBLIC_SITE_URL` to the real address.
- Fill in `email`, `resume` and `lifts` in `content/site.ts`.
- Do not run `pnpm db:seed` against the live database.
