# jackedengineer

The portfolio and notes site. Next.js 16, React 19, Tailwind CSS 4, TypeScript, Postgres. It runs on Cloudflare Workers (ADR-008); how it is set up there is in `docs/runbook.md`.

```bash
pnpm install
```

```bash
pnpm dev
```

```bash
pnpm check
```

`pnpm dev` runs the site on Node, which is the quickest way to change pages. To run it the way Cloudflare does, see [Running it as on Cloudflare](#running-it-as-on-cloudflare).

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
| Markdown to an HTML tree (runs in the drawing Worker) | `src/lib/markdown-tree.ts`, `workers/render/` |
| HTML tree to page, and the time limit on drawing | `src/lib/markdown.tsx`, `src/server/render/draw.ts` |
| Cloudflare settings: the two Workers, the cache, static file headers | `wrangler.jsonc`, `workers/render/wrangler.jsonc`, `open-next.config.ts`, `public/_headers` |
| How it runs on Cloudflare, and how to deploy it | `docs/runbook.md` |
| The spec, the plan and the decisions behind them | `spec/`, `tasks/`, `docs/decisions/` |

## The database

The site needs a Postgres (16 is what CI uses). Copy the example settings and put the database's address in `DATABASE_URL`:

```bash
cp .env.example .env.local
```

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

`pnpm db:migrate` creates or updates the tables. `pnpm db:seed` loads the four sample notes; it is safe to run twice and refuses to run in production.

## The studio

The studio at `/studio` on the blog's address (`blog.localhost:3000` locally, `blog.jacked.dev` live) is where notes are written and published. It is for one person, signed in with a passkey. It needs two more values in `.env.local`, `BETTER_AUTH_SECRET` and `STUDIO_SETUP_TOKEN`. Each is a random value; this prints one:

```bash
openssl rand -hex 32
```

To enrol your passkey, open `http://blog.localhost:3000/studio/setup`, paste the setup token and follow the browser's prompt. That works once: when a passkey exists, the page closes. Then remove `STUDIO_SETUP_TOKEN` from the environment.

After that, sign in at `/studio/sign-in`.

If you lose the passkey, point `DATABASE_URL` at the site's database and run this. It shows what a reset would remove and changes nothing:

```bash
pnpm studio:reset
```

It prints the exact command that does the reset, which names the database so it cannot hit the wrong one. After a reset, set a new `STUDIO_SETUP_TOKEN` on the host and enrol again at `/studio/setup`.

A passkey is tied to the blog's address. One made on `blog.localhost` does not work on the live site, and the other way round. The portfolio's `/studio` sends you to the blog's.

### Writing and publishing

- **New note** on `/studio` starts a draft. Text is saved about a second after you stop typing, and the top of the editor always says whether it is saved.
- **Preview** shows the note as readers will see it. **History** lists the copies kept while you wrote (at most one every ten minutes, and one at each publish); any of them can be read and restored.
- **Publish** puts the saved text on the site and gives the note its entry number. Later edits stay private until you press **Publish changes**.
- **Unpublish** takes the note off the site. It keeps its text, its history and its number.
- **Change the address** moves a note. If it has ever been public, the old address redirects to the new one for good, so such a note cannot move back to an address it has left. It can move on to a new one.
- A draft that was never published can be deleted. A note that has been published can only be unpublished.

A published change shows on the note's page, the home page, the notes list, the feed, the sitemap, `llms.txt` and the Markdown copy within a few seconds, with no deploy.

## Running it as on Cloudflare

The site is two Workers: the app itself, and a small one that draws notes (ADR-008). This builds both and runs them on the Workers runtime locally, with local copies of the cache and Hyperdrive pointed at `DATABASE_URL`. It needs no Cloudflare account.

```bash
pnpm cf:build
```

```bash
pnpm cf:preview
```

It serves the site at `http://localhost:8787`, reading its settings from `.env.local`. The site's two addresses are fixed into the build, so before `pnpm cf:build` set them to that port in `.env.local`: `NEXT_PUBLIC_SITE_URL=http://localhost:8787` and `NEXT_PUBLIC_BLOG_URL=http://blog.localhost:8787`.

`pnpm build` alone makes the Next.js build. It reads no database; the only settings it needs are the two addresses, and it stops at once, naming the setting, if either is missing or wrong.

## Tests

`pnpm check` runs the linter, the type checker, and the unit and integration tests. The integration tests run the real migrations on a Postgres that lives in memory, so they need no database server.

The browser tests build both Workers and run them on the Workers runtime against a real Postgres, as CI does:

```bash
E2E_DATABASE_URL=postgres://user:password@localhost:5432/portfolio_e2e pnpm test:e2e
```

That command empties the database it is given, so it refuses any database whose name does not contain `e2e` or `test`. It needs Chromium for Playwright (`pnpm exec playwright install chromium`) and takes a few minutes, most of it the build.

After a build, `pnpm cf:size` checks that each Worker is within Cloudflare's 10 MiB limit, and that none of the Markdown code has ended up in the site's Worker.

One of the browser tests, `e2e/script-weight.spec.ts`, measures the script each public page loads and fails if a page has grown more than 2 kB since before the studio existed, or if any of the editor's code reaches a public page.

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

## Before going live

The Cloudflare and Neon set-up, the deploy and the rollback are in `docs/runbook.md`. Apart from those:

- Fill in `email`, `resume` and `lifts` in `content/site.ts`.
- Do not run `pnpm db:seed` against the live database.
- After enrolling your passkey, delete `STUDIO_SETUP_TOKEN` from the Worker's secrets.
- On the first deploy, publish a test note, open its page, then unpublish it. Within about ten seconds its address should say "not found" and it should be gone from the home page, the notes list and the feed. This has only been tested on the Workers runtime locally.
