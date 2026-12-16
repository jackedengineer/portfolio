# ADR-003: Public pages are cached by tag and refreshed on publish

Status: accepted

Date: 2026-12-11

## Context

Notes now live in a database, but readers should still get prebuilt pages, and a published note must show within seconds without a deploy.

## Decision

Turn on Next.js Cache Components with Partial Prefetching. Every public read goes through a function in `src/server/notes/public.ts` marked `'use cache'` and tagged `notes`. Cached data is refreshed every five minutes and never served when it is more than a day old. Publishing, unpublishing and moving a note call `updateTag("notes")`, and refresh the tag once more six seconds later (ADR-007 says why).

One tag covers everything. With tens of notes, finer tags would save nothing and add ways to forget one.

The rendered Markdown is cached with the note, so the syntax highlighter runs once per publish.

Looking a note up by address reads the one cached list. Only an address found there goes on to the per-note cache, so an address nobody published costs no query however many are tried.

The note route sets `ensureStatic = "navigation"`. A note published after the build is rendered in full on its first visit and then stored. Because that first visit waits, an unknown or unpublished address answers with a real 404 and not a page that says "not found" under a 200.

## What the framework required

Found by building, and each fixed the way its documentation says:

- **Route settings.** `dynamic` and `dynamicParams` are not allowed. They were removed.
- **The clock.** A prebuilt page may not call `new Date()`. The footer's year is read in a cached function.
- **An empty site.** `generateStaticParams` must return at least one address. With nothing published it returns a placeholder, `no-notes-yet`, which is "not found". This was the first risk in the plan. The build passes against an empty database.

## Alternatives considered

- **Render every request from the database.** Simple, but every visit costs a query and a Markdown render.
- **`unstable_cache` and `revalidateTag` without Cache Components.** Works today. The framework's documentation says Cache Components and Partial Prefetching become the only mode in the next major version, so starting there avoids a migration.
- **One tag per note.** More precise than needed at this size.

## Consequences

- `pnpm build` needs a reachable database.
- A change made straight in the database shows within five minutes of the next visit. The lifetime was an hour until module 4, when it became the backstop for a refresh that is cut short as well. Changes made through the studio show at once. A deploy clears the cache entirely.
- The framework stores the "not found" answer for each address it is asked for, tagged `notes`. Publishing a note at that address refreshes the tag and replaces it.
- The Markdown copy at `/notes/<slug>.md` is rendered per request from cached data. It is plain text, so that costs nothing worth prebuilding.

## Update, 2026-12-15: without Cache Components

The site moved to Cloudflare Workers (ADR-008), whose adapter does not yet fully support Cache Components, so they are off. The alternative turned down above is now the decision.

- **The data is cached, the pages are drawn per request.** The public reads in `src/server/notes/public.ts` use `unstable_cache` under the same `notes` tag and the same 300-second lifetime. Every page and file that shows notes is `dynamic = "force-dynamic"`. The studio's actions are unchanged: `updateTag("notes")`, then the refresh six seconds later.
- **The build reads no database.** There is nothing to prebuild, so the `no-notes-yet` placeholder, `ensureStatic` and the cached year in the footer are gone. `pnpm build` passes with no `DATABASE_URL`.
- **Dates come back as text.** The cache stores JSON. The cached functions store dates as ISO text and the exported ones turn them back into dates, so callers see one shape, cached or not.
- **The drawn Markdown is cached once per published version.** The renderer returns plain data, so the drawing is kept under the note's address and published time, with no tag: a new version is a new entry (ADR-005).
- **A "not found" is answered per request.** It costs no query: the address is looked up in the one cached list.

### What this changed in the studio

With Cache Components the framework kept a page that was left, hidden, and showed it again on Back. Without them it takes the page down, and Back draws it again from the copy it was first drawn from. For the editor that copy is out of date, and its text may not even be stored yet.

- **A note's desk** (`src/components/studio/desk.ts`) now holds what the editor held: the newest text, the saving and its retries, a save problem, where the note stands, whether it was deleted, and CodeMirror's text and undo history. It lives as long as the tab keeps the site's script, so a reload or a sign-out drops it. The editor picks its desk up again on the way back. A desk is kept over the page's copy unless the page brings a newer version and nothing on the desk is waiting to be stored. At most ten are kept; one with unsaved text, or on screen, is never dropped.
- **The notes list** reads itself again when Back shows a copy this tab has shown before. Each drawing of the list carries a mark of its own to tell the two apart.
- The browser tests in `e2e/return.spec.ts` are unchanged and pass.
