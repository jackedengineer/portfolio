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
