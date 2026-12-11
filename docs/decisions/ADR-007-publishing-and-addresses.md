# ADR-007: What publishing changes, and how a note keeps its addresses

Status: accepted

Date: 2026-12-11

## Context

Publishing, unpublishing and moving a note are the three actions that change what readers see. ADR-002 says what is stored and ADR-003 how public pages are cached. This records the rules of the actions themselves.

## Decision

**Publishing.** The editor saves first, then publishes the version it holds, so what goes public is the text on screen. Publishing text that readers already see writes nothing: no new copy, and the "updated" date does not move.

Before a note is published it is drawn once, on half the time a public page allows (ADR-005). A note the renderer gives up on is refused with the owner watching. Without this, such a note would become a public page that fails for every reader.

**Unpublishing.** The pointer to the public copy is cleared and nothing else. The note keeps its text, its history, its entry number and the date it first went public, and gets the number back when it is published again. A note that has had a number can never be deleted, only unpublished.

**Addresses.** Until a note is first published its address follows its title. The owner can choose an address at any time, and a chosen one no longer follows the title (`note.slug_chosen`).

When a note with an entry number moves, its old address is kept as a redirect. A redirect names the note and not an address, so a note moved twice sends both old addresses straight to the newest, with no chain. Moving back to an old address removes the redirect from it. A new address is refused if another note has it or if it still redirects to another note. A never-published note's old address is simply dropped: nobody has seen it.

Redirects to a note that is not public are not served. They would tell a visitor that an unpublished note exists at a guessable place.

**Reaching readers.** Each action that succeeds refreshes the `notes` cache tag from inside the server action (`updateTag`), which every public read carries, the list of redirects included. The next request for any public page is built fresh.

One refresh is not enough. A public page that is being rebuilt when the change lands has already read the note as it was. It is stored when it finishes, after the refresh, so the cache takes it for newer than the change it missed. A browser test reproduced this every run: a note unpublished while its page was being rebuilt stayed public. So each action refreshes the tag again two seconds and six seconds later, after the response (`after`, then `revalidateTag` with `expire: 0`). A render is stopped at four seconds (ADR-005), so by the last refresh any rebuild that began before the change has been stored, and a rebuild that begins after the change reads the new state.

If the server stops before those later refreshes run, a page caught this way stays stale until its cached data is five minutes old. That lifetime was an hour before this was found.

## Alternatives considered

- **Refreshing once and relying on the cache lifetime.** A note that was unpublished could stay public for as long as the lifetime.
- **Not caching the note page.** Every visit would query the database and highlight the code again, which is what ADR-003 set out to avoid.
- **A redirect table of address pairs.** It needs every row rewritten when a note moves again, or it serves chains.
- **Letting an unpublish free the entry number.** Numbers that are reused make "No. 005" mean two different notes over time.
- **Publishing the editor's text directly, without saving first.** One request fewer, and two versions of "the text" to keep in step.

## Consequences

- A change of address does not raise the note's version, so it never conflicts with typing in the same tab.
- A change of address takes the note's row and then the address lock, the order a save takes them. A test races the two against Postgres and fails with a deadlock if the order is reversed.
- The browser tests take one note through its whole public life and require each change on every public page within five seconds.
- `e2e/script-weight.spec.ts` sets each public page's limit from what the site loaded before the studio existed (139.1 kB for the home page, 142.8 kB for the notes pages), plus 2 kB. The spec's figure of 134 kB could not be reproduced by measuring what a browser fetches.

## Dependency audit

`pnpm audit --prod` on 2026-12-11 reports no high or critical finding. It reports one moderate finding, GHSA-67mh-4wv8-2f99, in `esbuild` at or below 0.24.2, reached through `better-auth` → `drizzle-kit` → `@esbuild-kit`. The flaw lets a website read from esbuild's development server. The site never starts that server: `drizzle-kit` is used from the command line to write and run migrations. It is left as it is until `drizzle-kit` drops the dependency.
