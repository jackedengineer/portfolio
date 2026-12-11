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

When a note with an entry number moves, its old address is kept as a redirect. A redirect names the note and not an address, so a note moved twice sends both old addresses straight to the newest, with no chain. A new address is refused if another note has it or if it still redirects to another note. A never-published note's old address is simply dropped: nobody has seen it.

A note with an entry number cannot move back to an address it left. The redirect is permanent (status 308), and a browser keeps a permanent redirect for good unless told otherwise. Take a note that moved from A to B and back to A. A browser that followed A to B while the note was at B is sent from B to A by the site and from A to B by its own memory, and gives up with "too many redirects" at both addresses. A browser test reproduced this in Chromium, so the move back is refused, and the note can move on to a third address instead.

Redirects to a note that is not public are not served. They would tell a visitor that an unpublished note exists at a guessable place.

**Reaching readers.** Each action that succeeds refreshes the `notes` cache tag from inside the server action (`updateTag`), which every public read carries, the list of redirects included. The next request for any public page is built fresh.

One refresh is not enough. A public page that is being rebuilt when the change lands has already read the note as it was. It is stored when it finishes, after the refresh, so the cache takes it for newer than the change it missed. A browser test reproduced this every run: a note unpublished while its page was being rebuilt stayed public. So each action refreshes the tag once more, six seconds later, after the response (`after`, then `revalidateTag` with `expire: 0`). Drawing a page's text is stopped at four seconds (ADR-005), so by then a rebuild that began before the change has normally been stored, and a rebuild that begins after the change reads the new state.

There is one later refresh because the framework sends one. A refresh asked for inside `after` is queued, and the queue is acted on when all the work left for after the response has finished. Two were asked for at first, at two seconds and at six, and both reviews of this module found that only the last was ever sent.

What this leaves:

- A page caught mid-rebuild shows the note as it was for about six seconds. Every other change is public within five seconds; this case is not.
- Six seconds is a judgement, not a bound. Only the Markdown step is limited to four seconds, and a server that is busy drawing queues other rebuilds behind it. A rebuild stored later than six seconds after the change stays stale until its cached data is five minutes old. That lifetime was an hour before this was found.
- The same holds if the server stops before the later refresh runs.
- A failure to arrange the later refresh is logged as `notes.refresh` and does not fail the action: the change is already stored, and "could not unpublish" would be untrue.

## Alternatives considered

- **Refreshing once and relying on the cache lifetime.** A note that was unpublished could stay public for as long as the lifetime.
- **An earlier second refresh as well.** It would have to come from a separate request, because of how `after` queues them: a call from the editor two seconds later, or the server calling itself. Both add a moving part to shorten a six-second window that needs a rebuild to be under way at the very moment of the change.
- **Letting a note move back, and deleting the redirect at the address it returns to.** This was built first. It loops in any browser that followed the redirect, as described above.
- **Telling browsers not to keep the redirect.** With `Cache-Control: max-age=0` on the 308 a browser would ask again each time, and a move back would be safe. On `next start` the header of a prebuilt page is the framework's (`s-maxage=300, stale-while-revalidate=86100`), and overriding it in `next.config.ts` changes the caching of every note page on a host where it could not be tried.
- **Showing the note at the address in between instead of redirecting from it.** After A, B and back to A, the address B would serve the note with A as its canonical address, so no browser could bounce. It keeps the move back at the cost of a second kind of old address. It is the way to go if moving back is wanted.
- **Not caching the note page.** Every visit would query the database and highlight the code again, which is what ADR-003 set out to avoid.
- **A redirect table of address pairs.** It needs every row rewritten when a note moves again, or it serves chains.
- **Letting an unpublish free the entry number.** Numbers that are reused make "No. 005" mean two different notes over time.
- **Publishing the editor's text directly, without saving first.** One request fewer, and two versions of "the text" to keep in step.

## Consequences

- A change of address does not raise the note's version, so it never conflicts with typing in the same tab.
- A change of address takes the note's row and then the address lock, the order a save takes them. A test races the two against Postgres and fails with a deadlock if the order is reversed.
- The browser tests take one note through its whole public life and require each change on every public page within five seconds. The one exception is the test that catches a page mid-rebuild, which allows ten.
- An owner who moves a published note by mistake cannot undo it. The note can move again, to an address it has not had.
- With the framework's built-in cache, which the browser tests and `next start` use, a refreshed tag is remembered in the server's memory and the pages are stored on disk. If the server restarts without a new build after a note is unpublished, and nobody asked for the note's page in between, the stored page can be served again: as fresh for up to five minutes, then once more as stale. The site is meant for Vercel, where this state is the platform's, and no browser test covers it there.
- Not tried on Vercel: that work left for `after` is still run six seconds on, and that an unpublished note is gone from every public page. Both are on the list in the README for the first deploy.
- `e2e/script-weight.spec.ts` sets each public page's limit from what the site loaded before the studio existed (139.1 kB for the home page, 142.8 kB for the notes pages), plus 2 kB. The spec's figure of 134 kB could not be reproduced by measuring what a browser fetches.

## Dependency audit

`pnpm audit --prod` on 2026-12-11 reports no high or critical finding. It reports one moderate finding, GHSA-67mh-4wv8-2f99, in `esbuild` at or below 0.24.2, reached through `better-auth` → `drizzle-kit` → `@esbuild-kit`. The flaw lets a website read from esbuild's development server. The site never starts that server: `drizzle-kit` is used from the command line to write and run migrations. It is left as it is until `drizzle-kit` drops the dependency.
