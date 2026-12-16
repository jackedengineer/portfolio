# Tasks: Studio V1

Plan: `tasks/archive/studio-plan.md`. Spec: `spec/SPEC-studio.md`.

Every task also meets the standing bar: `pnpm check` passes, nothing else regressed, the behaviour was run for real, and the documents it affects are updated. Tests for repository and sign-in logic are written first and seen to fail.

---

# Module 1: `content-store`

## Task 1: Database client, environment check and test database

**Description:** Add a reader that validates the environment, the `pg` client behind one `Database` type, and a helper that gives a test an in-memory database with the migrations applied. Record why the project uses Drizzle with `pg`.

**Acceptance criteria:**
- [x] Reading the environment without `DATABASE_URL`, or with a secret shorter than 32 characters, throws an error that names the variable
- [x] A test obtains an in-memory database and runs a query through the `Database` type
- [x] No file outside `src/db/` imports `pg` or PGlite

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/env.test.ts src/db`
- [x] `pnpm check`

**Dependencies:** None

**Files likely touched:**
- `src/server/env.ts`, `src/server/env.test.ts`
- `src/db/client.ts`, `src/db/testing.ts`
- `docs/decisions/ADR-001-postgres-with-drizzle-and-pg.md`

**Estimated scope:** Medium

## Task 2: Notes schema and first migration

**Description:** Define the `note`, `revision` and `redirect` tables, generate the first migration, and add the database commands. Record the working copy and revision model.

**Acceptance criteria:**
- [x] `pnpm db:migrate` creates the three tables on an empty Postgres, and running it again changes nothing
- [x] The database refuses a note that points at a published revision but has no entry number
- [x] Two notes cannot share an address or an entry number

**Verification:**
- [x] Tests pass: `pnpm vitest run src/db/schema.test.ts`
- [x] Manual check: `pnpm db:migrate` twice against a local Postgres 16

**Dependencies:** Task 1

**Files likely touched:**
- `src/db/schema.ts`, `src/db/schema.test.ts`
- `drizzle.config.ts`, `drizzle/0000_*.sql`
- `package.json` (the `db:` commands)
- `docs/decisions/ADR-002-working-copy-and-revisions.md`

**Estimated scope:** Medium

## Task 3: Create, publish and read notes in the repository

**Description:** Add the smallest repository path that proves the model: create a note, publish it, and read it the way the public site will. Includes generating an address from a title.

**Acceptance criteria:**
- [x] Publishing stores a revision and assigns the next entry number, and two publishes never get the same number
- [x] The public reads return only published notes, newest number first, with the published revision's text
- [x] A draft's address returns nothing from the public reads

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes`

**Dependencies:** Task 2

**Files likely touched:**
- `src/server/notes/types.ts`, `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`
- `src/server/notes/slug.ts`, `src/server/notes/slug.test.ts`

**Estimated scope:** Medium

## Checkpoint 1a: after tasks 1 to 3

- [x] `pnpm check` passes
- [x] Repository tests run against the real migration, not a hand-written schema

## Task 4: Seed the sample notes

**Description:** Move the four Markdown files to `content/samples/` and add `pnpm db:seed`, which loads them as published sample notes. The frontmatter parser moves with them.

**Acceptance criteria:**
- [x] On an empty migrated database the command creates four published notes with their numbers, dates and the sample mark
- [x] Running it a second time changes nothing
- [x] It refuses to run when `NODE_ENV` is `production`

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes/seed.test.ts`
- [x] Manual check: run it twice against a local Postgres and compare row counts

**Dependencies:** Task 3

**Files likely touched:**
- `content/samples/*.md` (moved)
- `src/server/notes/markdown-file.ts`, `src/server/notes/seed.ts`, `src/server/notes/seed.test.ts`
- `scripts/seed.ts`, `package.json`

**Estimated scope:** Medium

## Task 5: Home page and notes index read from the database

**Description:** Turn on Cache Components, add cached public reads tagged `notes`, and switch the home page and the notes index to them. Record the caching decision.

**Acceptance criteria:**
- [x] With a seeded database both pages list the four notes exactly as they do today
- [x] With an empty database both pages show their empty state and `pnpm build` passes
- [x] Neither page reads `content/` any more

**Verification:**
- [x] Build succeeds: `pnpm build` against a seeded and an empty database
- [x] Manual check: screenshots of both pages match the current ones

**Dependencies:** Task 4

**Files likely touched:**
- `next.config.ts`
- `src/server/notes/public.ts`
- `src/app/page.tsx`, `src/app/notes/page.tsx`
- `docs/decisions/ADR-003-tag-caching-for-public-pages.md`

**Estimated scope:** Medium

## Task 6: Note page and its Markdown copy read from the database

**Description:** Switch the note page and the `.md` route to the cached reads. This task starts by building against an empty database, which settles the first risk in the plan.

**Acceptance criteria:**
- [x] A published note's page and `.md` copy render as they do today
- [x] A draft's address and an unknown address return "not found" for both
- [x] `pnpm build` passes with no published notes, and ADR-003 says how

**Verification:**
- [x] Build succeeds: `pnpm build` against a seeded and an empty database
- [x] Manual check: `curl -i` a published address, a draft address and each `.md` copy

**Dependencies:** Task 5

**Files likely touched:**
- `src/app/notes/[slug]/page.tsx`
- `src/app/md/[file]/route.ts`
- `src/server/notes/public.ts`

**Estimated scope:** Small

## Task 7: Feed, sitemap and `llms.txt` read from the database

**Description:** Switch the remaining public outputs to the cached reads and delete the file loader.

**Acceptance criteria:**
- [x] The feed, the sitemap and `llms.txt` list exactly the published notes
- [x] `src/lib/notes.ts` no longer reads files, and nothing imports a file reader at request time
- [x] The formatting helpers the pages use keep their tests

**Verification:**
- [x] Tests pass: `pnpm check`
- [x] Manual check: `curl` each output against a seeded database

**Dependencies:** Task 6

**Files likely touched:**
- `src/app/feed.xml/route.ts`, `src/app/llms.txt/route.ts`, `src/app/sitemap.ts`
- `src/lib/notes.ts`, `src/lib/notes.test.ts`

**Estimated scope:** Medium

## Task 8: Browser test setup with a real Postgres

**Description:** Add Playwright with a setup step that creates an empty database, migrates, seeds, builds and starts the site. Add the first browser tests for the public pages.

**Acceptance criteria:**
- [x] `pnpm test:e2e` passes from an empty database with one command
- [x] A test opens the home page, a note and its `.md` copy
- [x] A test confirms a draft's address returns "not found"

**Verification:**
- [x] `pnpm test:e2e` against a local Postgres 16

**Dependencies:** Task 7

**Files likely touched:**
- `playwright.config.ts`, `e2e/global-setup.ts`, `e2e/public.spec.ts`
- `package.json`, `README.md`

**Estimated scope:** Medium

## Task 9: CI on pull requests

**Description:** Add a GitHub Actions workflow that runs the checks, the build and the browser tests against a Postgres 16 service.

**Acceptance criteria:**
- [x] The workflow runs on every pull request and on pushes to `main`
- [x] It uses throwaway test values only, and no repository secret
- [x] It finishes in under ten minutes

**Verification:**
- [x] Manual check: the run on pull request 1 is green

**Dependencies:** Task 8

**Files likely touched:**
- `.github/workflows/ci.yml`

**Estimated scope:** Small

## Checkpoint 1: module `content-store` complete

- [x] Success criteria 1 and 8 hold
- [x] `pnpm check`, `pnpm build` and `pnpm test:e2e` pass
- [x] Code review and security review agents have reported, and required findings are fixed
- [x] Pull request 1 is open (number 2 on GitHub)

---

# Module 2: `owner-auth`

## Task 10: Sign-in tables and Better Auth wiring

**Description:** Add the tables Better Auth and its passkey plugin need, configure Better Auth with the Drizzle adapter, and mount its route. Record the passkey-only decision.

**Acceptance criteria:**
- [x] The second migration adds the sign-in, passkey and rate-limit tables
- [x] The session endpoint answers "no session" when signed out
- [x] The app refuses to start sign-in without `BETTER_AUTH_SECRET`

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/auth`
- [x] Manual check: `pnpm db:migrate` against a local Postgres

**Dependencies:** Task 9

**Files likely touched:**
- `src/db/auth-schema.ts`, `drizzle/0001_*.sql`
- `src/server/auth/auth.ts`, `src/server/auth/auth.test.ts`
- `src/app/api/auth/[...all]/route.ts`
- `docs/decisions/ADR-004-passkey-only-sign-in.md`

**Estimated scope:** Medium

## Task 11: Enrolment rule

**Description:** Write the rule that decides whether a passkey may be enrolled, and connect it to the passkey plugin. The tests drive the real Better Auth handler.

**Acceptance criteria:**
- [x] A wrong token, a missing token and an unset `STUDIO_SETUP_TOKEN` are each refused
- [x] Enrolment is refused once one passkey exists, even with the right token
- [x] The token is compared in constant time and appears in no log line or response

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/auth/enrolment.test.ts`

**Dependencies:** Task 10

**Files likely touched:**
- `src/server/auth/enrolment.ts`, `src/server/auth/enrolment.test.ts`
- `src/server/auth/auth.ts`

**Estimated scope:** Small

## Task 12: Session guard for the studio

**Description:** Add `requireOwner()`, the guarded studio layout and a first studio page. Keep the studio out of search engines.

**Acceptance criteria:**
- [x] Signed out, `/studio` and any page under it redirect to `/studio/sign-in`
- [x] `requireOwner()` rejects a missing, expired or forged session
- [x] Studio pages carry `noindex`, and `robots.txt` disallows `/studio`

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/auth/session.test.ts`
- [x] Manual check: `curl -i /studio` signed out

**Dependencies:** Task 11

**Files likely touched:**
- `src/server/auth/session.ts`, `src/server/auth/session.test.ts`
- `src/app/studio/(guarded)/layout.tsx`, `src/app/studio/(guarded)/page.tsx`
- `src/app/robots.ts`

**Estimated scope:** Medium

## Checkpoint 2a: after tasks 10 to 12

- [x] The abuse-case tests for enrolment and signed-out access pass

## Task 13: Sign-in and setup pages

**Description:** Build the two pages a signed-out owner sees: sign in with a passkey, and enrol the first passkey with the setup token. Add sign-out.

**Acceptance criteria:**
- [x] The setup page enrols a passkey with the right token and lands in the studio
- [x] The sign-in page signs in with that passkey, and sign-out ends the session
- [x] Every failure shows a plain message, and the setup page says enrolment is closed once a passkey exists

**Verification:**
- [x] Manual check: both flows in Chromium with a virtual authenticator
- [x] Covered by the browser tests in task 15

**Dependencies:** Task 12

**Files likely touched:**
- `src/server/auth/client.ts`
- `src/app/studio/sign-in/page.tsx`, `src/app/studio/setup/page.tsx`
- `src/components/studio/passkey-forms.tsx`

**Estimated scope:** Medium

## Task 14: Rate limits on sign-in and enrolment

**Description:** Limit the passkey endpoints to 10 attempts per 15 minutes, counted in the database.

**Acceptance criteria:**
- [x] The eleventh attempt inside the window is refused
- [x] The count is stored in the database, not in memory
- [x] An attempt after the window passes is accepted again

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/auth/rate-limit.test.ts`

**Dependencies:** Task 13

**Files likely touched:**
- `src/server/auth/auth.ts`, `src/server/auth/rate-limit.test.ts`

**Estimated scope:** Small

## Task 15: Browser tests for enrolment and sign-in

**Description:** Add browser tests that use a virtual passkey, and a shared signed-in starting point for later tests.

**Acceptance criteria:**
- [x] Enrol, sign out and sign in pass end to end
- [x] A wrong token and a second enrolment are refused in the browser
- [x] A signed-out POST to a studio address is redirected, and the cookie is `httpOnly` with `sameSite=lax` (replaying a real studio action without a cookie moves to task 18, where the first action exists)

**Verification:**
- [x] `pnpm test:e2e`

**Dependencies:** Task 14

**Files likely touched:**
- `e2e/auth.spec.ts`, `e2e/fixtures.ts`

**Estimated scope:** Small

## Task 16: Security headers

**Description:** Add the script policy and, in production, strict transport security.

**Acceptance criteria:**
- [x] Every response carries the headers listed in the spec
- [x] The public pages and the studio run with no policy violation in the console
- [x] Strict transport security is sent only in production

**Verification:**
- [x] `pnpm test:e2e` (a headers test, and no console violations in any test)

**Dependencies:** Task 15

**Files likely touched:**
- `next.config.ts`, `e2e/headers.spec.ts`

**Estimated scope:** Small

## Task 17: Passkey reset script

**Description:** Add `pnpm studio:reset`, which deletes every passkey and session so enrolment reopens.

**Acceptance criteria:**
- [x] After the script, the enrolment rule allows one new passkey
- [x] Existing sessions stop working
- [x] The script prints what it removed and no secret

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/auth/reset.test.ts`

**Dependencies:** Task 16

**Files likely touched:**
- `src/server/auth/reset.ts`, `src/server/auth/reset.test.ts`
- `scripts/studio-reset.ts`, `package.json`, `README.md`

**Estimated scope:** Small

## Checkpoint 2: module `owner-auth` complete

- [x] Success criteria 2, 3, 15 and 16 hold
- [x] `pnpm check`, `pnpm build` and `pnpm test:e2e` pass
- [x] Review agents have reported, and required findings are fixed
- [x] Pull request 2 is open

---

# Module 3: `studio-editor`

## Task 18: Note list and new note

**Description:** Show every note in the studio with its state, and add the button that creates a draft and opens it.

From the module 2 review: the framework runs a server action by its id on any address, so the request-level guard does not cover one posted to `/` or `/studio/sign-in`. The browser test must post the create action's real id, with no session cookie, to an open address and see it refused.

What the build showed: an action posted to `/` or `/studio/sign-in` is passed on by the framework to the page that owns it, `/studio`, where the request-level guard turns a signed-out caller away. So the browser test cannot reach the action's own check. `src/app/studio/actions.test.ts` covers that check instead, for every action the file exports, and fails when the check is removed.

**Acceptance criteria:**
- [x] The list shows each note's title, state (draft, published, unpublished changes) and last edit, most recent first, with an empty state when there are none
- [x] "New note" creates a draft with a free address and opens it
- [x] The create action refuses when signed out

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes`
- [x] `pnpm test:e2e`

**Dependencies:** Task 17

**Files likely touched:**
- `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`
- `src/app/studio/actions.ts`, `src/app/studio/actions.test.ts`, `src/server/log.ts`
- `src/app/studio/(guarded)/page.tsx`, `src/components/studio/note-list.tsx`

**Estimated scope:** Medium

## Task 19: Save a draft with a version check

**Description:** Add the save path: parse the input, write it only if the note's version still matches, and log one line.

From the module 1 review: Drizzle's error message for a failed query includes its parameters, which here means note text. Log the Postgres error code and the operation name, never the message.

Decided while building: until a note is first published, its address follows its title on every save. Once it has an entry number the address stays put. Choosing an address by hand belongs to task 28, which will need a flag on the note so a chosen address stops following the title.

**Acceptance criteria:**
- [x] A save with the current version stores the fields and raises the version by one
- [x] A save with an old version is refused and the stored text is unchanged
- [x] Oversized or malformed input is refused, and the log line holds the note id and outcome but no note text

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes src/app/studio`

**Dependencies:** Task 18

**Files likely touched:**
- `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`
- `src/server/notes/input.ts`, `src/server/notes/input.test.ts`, `src/server/notes/types.ts`
- `src/app/studio/actions.test.ts`
- `src/app/studio/actions.ts`, `src/server/log.ts`

**Estimated scope:** Medium

## Task 20: Editor page with autosave

**Description:** Build the editor page with the note's fields and a plain text area, driven by the autosave state machine.

Found while building: a save sent after the session has ended is turned away by the request guard before the action runs, and reaches the editor as a failed request. The editor then asks the sign-in service whether there is a session, so it can say "your session has ended" and keep trying. Signing in from another tab is enough to get the text saved.

The fields cannot be typed into until the page's script has taken over, because text typed before that would never be sent.

**Acceptance criteria:**
- [x] Text is saved within about a second of pausing, the status says so, and a reload shows it
- [x] A refused save shows the conflict state, keeps the local text on screen and overwrites nothing
- [x] Leaving with unsaved text asks first

**Verification:**
- [x] Tests pass: `pnpm vitest run src/components/studio/autosave.test.ts`
- [x] `pnpm test:e2e`, including a second tab that makes the first one stale

**Dependencies:** Task 19

**Files likely touched:**
- `src/app/studio/(guarded)/notes/[id]/page.tsx`
- `src/components/studio/note-editor.tsx`, `src/components/studio/save-status.tsx`, `src/components/studio/use-autosave.ts`
- `src/components/studio/autosave.ts`, `src/components/studio/autosave.test.ts`
- `e2e/editor.spec.ts`

**Estimated scope:** Medium

## Checkpoint 3a: after tasks 18 to 20

- [x] A note can be created, typed into and reloaded with its text intact

## Task 21: CodeMirror editor

**Description:** Replace the text area with CodeMirror, loaded only inside the studio, with shortcuts and buttons for the blocks notes use.

Found while building: Tab is left unbound, so it always moves to the next control and the editor is never a keyboard trap. Lines are indented with Ctrl+] and Ctrl+[. The editor's look is a CodeMirror theme, because CodeMirror's own styles are outside the site's cascade layer and would win over rules in `globals.css`. Until the editor's script arrives the text is shown as plain text to read.

**Acceptance criteria:**
- [x] Undo, redo, bold, italic and link work from the keyboard, and buttons insert a TL;DR, a margin note and a code sample
- [x] The editor has a label, and the keyboard can leave it without a mouse
- [x] Autosave behaves exactly as in task 20

**Verification:**
- [x] `pnpm test:e2e`
- [x] Manual check: keyboard-only pass through the editor

**Dependencies:** Task 20

**Files likely touched:**
- `src/components/studio/markdown-editor.tsx`, `src/components/studio/editor-commands.ts`, `src/components/studio/editor-commands.test.ts`
- `src/components/studio/note-editor.tsx`

**Estimated scope:** Medium

## Task 22: Live preview from the public renderer

**Description:** Show the working text rendered by the same code as the public page, beside the editor on wide screens and as a second tab on narrow ones.

How it was built: the preview is a server action that returns the rendered text, so the risk the plan named (falling back to a framed page) did not come up. The page renders the first preview itself. The note's two-column layout is now a container query on the sheet, so it follows the room the note has and not the window.

**Acceptance criteria:**
- [x] The preview's output for a note equals the public page's output for the same text
- [x] The preview follows the text within about half a second of pausing
- [x] Below 1024 pixels the editor and preview are two tabs

**Verification:**
- [x] `pnpm test:e2e`
- [x] Manual check: screenshots at 390 and 1440 pixels

**Dependencies:** Task 21

**Files likely touched:**
- `src/app/studio/actions.ts`
- `src/components/studio/preview.tsx`, `src/components/studio/note-editor.tsx`
- `src/server/notes/input.ts`, `src/server/notes/types.ts`, `e2e/preview.spec.ts`
- `src/app/globals.css`

**Estimated scope:** Medium

## Task 23: Revisions taken while editing

**Description:** Make the save path store a revision when the last one is more than ten minutes old.

Decided while building: a copy of any kind counts towards the ten minutes, so a save soon after a publish keeps nothing. The same text is never kept twice in a row. A save that changes nothing writes nothing at all: no new version, no new date.

Changed after review: the copy holds the text the save replaces, not the text it stores. Keeping the stored text lost the last text of a sitting, because the next sitting's first keystroke was the save that was "due". The first save of a note therefore keeps nothing, since it replaces no text. The criteria below are reworded to match; ADR-002 has the reasoning.

**Acceptance criteria:**
- [x] Saves of changed text less than ten minutes apart leave one revision
- [x] A save more than ten minutes after the last revision leaves another, holding the text it replaced
- [x] A save that changes nothing leaves none

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes` (the clock is passed in)

**Dependencies:** Task 22

**Files likely touched:**
- `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`

**Estimated scope:** Small

## Task 24: History panel with view and restore

**Description:** List a note's revisions, show any of them rendered, and restore one.

**Acceptance criteria:**
- [x] The panel lists every revision with its time and why it was taken, and shows the selected one rendered
- [x] Restoring replaces the working text, and the replaced text is stored as a revision first
- [x] A restore from a stale tab is refused

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes`
- [x] `pnpm test:e2e`

**Found while building:**
- A restore names the version it replaces, as a save does. The editor saves what was typed first and refuses to restore while any of it is still unsaved, so a restore never discards text the site has not stored.
- After a restore the page loads again. The editor's undo history belongs to the replaced text, and reloading is the sure way to drop it.
- The text a restore replaces is not kept a second time when the newest copy already holds it.
- From 1024 pixels up there is now one switch beside the editor: Preview or History. The earlier test that said "nothing to switch" was rewritten for that.

**Dependencies:** Task 23

**Files likely touched:**
- `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`
- `src/app/studio/actions.ts`
- `src/components/studio/history.tsx`, `e2e/history.spec.ts`

**Estimated scope:** Medium

## Task 24b: Delete a note that was never published

**Description:** Add a delete action for drafts that have never been public. Added after the plan was approved, numbered 24b so later task numbers stay as they are.

**Acceptance criteria:**
- [x] A never-published note is deleted, with its revisions, after a confirmation
- [x] A note that has an entry number is refused, whether it is public now or not
- [x] The action refuses when signed out

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes`
- [x] `pnpm test:e2e`

**Found while building:**
- The rule is part of the delete statement itself (`where no is null`), so a note published at the same moment is not deleted.
- A note that is already gone counts as deleted: the editor leaves for the list either way.
- The framework hides a page that is left and shows the same page again on the way back. Testing "Back after a delete" showed the editor had been written as if leaving destroyed it: after any return to a note, the text editor showed the text the page first loaded and every save was refused as out of date. Fixed in its own commit, with `e2e/return.spec.ts`. The same behaviour kept visited studio pages hidden in the document after signing out, and brought the notes list back out of date; both fixed there too.
- A deleted note's page says so if Back brings it back as it was left, and is "not found" if the site is asked for it again.
- Browser tests must not match hidden pages: `getByRole` leaves them out, `getByText` and `getByLabel` do not.

**Dependencies:** Task 24

**Files likely touched:**
- `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`
- `src/app/studio/actions.ts`
- `src/components/studio/note-editor.tsx`

**Estimated scope:** Small

## Task 25: Keyboard, screen-size and accessibility pass

**Description:** Add `@axe-core/playwright`. Check the sign-in, setup, list and editor pages with axe, the keyboard and four screen widths, and fix what is found.

**Acceptance criteria:**
- [x] axe reports no serious or critical violation on the four pages
- [x] Every control is reachable and usable from the keyboard, with a visible focus mark
- [x] The pages hold together at 320, 768, 1024 and 1440 pixels

**Verification:**
- [x] `pnpm test:e2e` (an accessibility test per page)
- [x] Manual check: screenshots at the four widths

**Found while building:**
- axe reports nothing, at any impact, on the sign-in page, the setup page (closed, and open with a refused token), the list, and the editor while writing, previewing, reading history and showing a save problem, at 320, 768, 1024 and 1440 pixels. A test puts a fault into a page to prove the check can find one.
- axe cannot judge the contrast of text over the page's grid, because the grid is a background image. `src/styles/theme.test.ts` checks every text colour against every surface by calculation.
- Every control is a Tab stop, in reading order, with a focus mark. The text editor draws its mark on its frame.
- One change came out of the screenshots: at 320 pixels a note's address broke in the middle of a word. It now breaks at a hyphen where it can.
- Not checked: a real phone, Safari, and any screen reader.

**Dependencies:** Task 24b

**Files likely touched:**
- `e2e/a11y.spec.ts`, `package.json`
- Studio components, as the findings require

**Estimated scope:** Medium

## Checkpoint 3: module `studio-editor` complete

- [x] Success criteria 4, 5, 6, 10, 13, 14 and 19 hold
- [x] `pnpm check`, `pnpm build` and `pnpm test:e2e` pass
- [x] Review agents, including the accessibility agent, have reported, and required findings are fixed
- [x] Pull request 3 is open (number 4 on GitHub)

What the three reviews changed, beyond the tasks above:

- **Saving.** A save whose answer is lost is sent again before any newer text, and the server answers a repeat of stored text as saved. The row is locked for a save, a restore and a delete. A delete carries the note's version. "Save now" keeps sending until nothing is waiting. The question the browser asks before leaving with unsaved text now outlives a page being hidden. (ADR-002, ADR-006)
- **Rendering.** A render stops after four seconds or a hundred levels of nesting, and the studio says so instead of failing. The highlighter moved to Shiki's JavaScript engine so the limit can stop it. The preview asks for one render at a time. (ADR-005)
- **Sign-in.** A failed session lookup no longer puts the session token in the log or in the error. Signing out in one tab takes the studio off the screen in the others.
- **Accessibility.** The save line and its problem notice are reachable and announced; focus moves to a chosen history copy; the formatting buttons are a group with visible shortcuts; delete asks in a dialog whose first button keeps the draft; nothing sits under the sticky bar at 320 pixels; long words wrap.
- **History.** The list shows the 500 newest copies and says so when there are more.

Left for later, none of it required by the spec: a worker thread for rendering, paging for copies older than the newest 500, a longer passkey timeout, page titles per note, an announcement after a delete, `aria-invalid` on the setup token, and dates written out for screen readers.

For module 4: publishing must render the note within a stricter limit than the preview's before it makes anything public.

---

# Module 4: `publishing`

## Task 26: Publish and republish from the studio

**Description:** Add the publish action and the bar that shows a note's state. Publishing refreshes the `notes` cache tag.

From the module 1 review: the browser test must visit a draft's address before publishing it, because the framework stores that "not found" answer. Publishing text that has not changed must not add a revision or move the updated date.

From the module 3 review: before a note is published it is drawn on half the time a public page allows, and refused if the renderer gives up. The editor saves first and publishes the version it holds.

**Acceptance criteria:**
- [x] Within five seconds of publishing, the note page, the notes index, the home page, the feed, the sitemap, `llms.txt` and the `.md` copy show the note
- [x] Editing a published note leaves all of those unchanged, and the studio says there are unpublished changes
- [x] Publishing again updates them and keeps the entry number

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes`
- [x] `pnpm test:e2e`

**Dependencies:** Task 25

**Files likely touched:**
- `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`
- `src/app/studio/actions.ts`
- `src/components/studio/publish-bar.tsx`, `e2e/publish.spec.ts`

**Estimated scope:** Medium

## Task 27: Unpublish

**Description:** Add the action that takes a note off the public site.

**Acceptance criteria:**
- [x] Within five seconds the note's address returns "not found" and it is gone from every public list
- [x] The note keeps its entry number and gets it back when published again
- [x] The action asks for confirmation and refuses when signed out

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes`
- [x] `pnpm test:e2e`

**Dependencies:** Task 26

**Files likely touched:**
- `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`
- `src/app/studio/actions.ts`, `src/components/studio/publish-bar.tsx`
- `e2e/publish.spec.ts`

**Estimated scope:** Small

## Task 28: Change a published note's address

**Description:** Add the action that changes a note's address and writes a redirect, and make the public note route follow redirects.

From task 19: a never-published note's address follows its title on every save. This task lets the owner choose an address, so it adds a flag on the note that stops a chosen address from following the title. For a note with no entry number, the change writes no redirect.

**Acceptance criteria:**
- [x] The old address answers with a permanent redirect to the new one
- [x] An address used by another note or another note's redirect is refused, and nothing changes
- [x] Changing an address back cannot cause a redirect loop (reworded in review, see below)

**Verification:**
- [x] Tests pass: `pnpm vitest run src/server/notes`
- [x] `pnpm test:e2e`

**Dependencies:** Task 27

**Files likely touched:**
- `src/server/notes/notes.ts`, `src/server/notes/notes.test.ts`
- `src/app/notes/[slug]/page.tsx`
- `src/app/studio/actions.ts`, `src/components/studio/publish-bar.tsx`

**Estimated scope:** Medium

## Checkpoint 4a: after tasks 26 to 28

- [x] Success criteria 7, 9 and 11 hold in the browser tests

## Task 29: Release checks and setup instructions

**Description:** Add the script-weight check, triage the dependency audit, and write the setup instructions.

Changed while building:

- The check is a browser test, `e2e/script-weight.spec.ts`, and not a script. CI already runs the browser tests, so the workflow file did not need to change. It also fails if any of the editor's code reaches a public page.
- The spec's figure of 134 kB could not be reproduced. Measured as a browser loads the page, the site before the studio (commit 1c95fea on `main`) loaded 139.1 kB on the home page and 142.8 kB on the notes pages. Now they load 139.7 kB and 143.4 kB: 0.6 kB more. The limit is each page's earlier figure plus 2 kB.
- The audit reports one moderate finding and nothing higher. ADR-007 explains it.

**Acceptance criteria:**
- [x] A check fails when a public page loads more than 2 kB above what it loaded before the studio, and passes now
- [x] `pnpm audit --prod` shows no high or critical finding that is not explained in `docs/decisions/`
- [x] The README covers the environment variables, migrating, seeding, enrolling a passkey and resetting

**Verification:**
- [x] `pnpm test:e2e script-weight` against the built site
- [x] `pnpm audit --prod`

**Dependencies:** Task 28

**Files likely touched:**
- `scripts/measure-public-js.mjs`, `.github/workflows/ci.yml`
- `README.md`, `.env.example`

**Estimated scope:** Small

## Checkpoint 4: Studio V1 complete

- [x] All 19 success criteria hold, or are listed as unverified with the reason
- [x] `pnpm check`, `pnpm build` and `pnpm test:e2e` pass
- [x] Review agents have reported, and required findings are fixed
- [x] Pull request 4 is open (number 5 on GitHub)

Success criteria that hold with a qualification, or are unverified:

- **7** (public within five seconds) holds in the browser tests for every change but one. A page that was being rebuilt at the moment of the change shows the note as it was for about six seconds.
- **11** (permanent redirect) holds. Added in review: a note cannot move back to an address it left.
- **12** (script weight) holds against the measured figures, 139.1 kB and 142.8 kB, not the spec's 134 kB, which could not be reproduced.
- **13** (keyboard and axe) holds in the browser tests. No screen reader has been tried.
- Unverified everywhere: a real phone, Safari, Neon, and Vercel. On Vercel that includes the refresh that runs six seconds after a change.

What the two reviews of module 4 changed:

- **The later refresh.** Two were written, at two seconds and at six. The framework only ever sent the last, because a refresh asked for after the response waits for all the work left there. The code, its test and ADR-007 now say one, at six seconds. The action no longer answers "could not publish" when the change is stored and only the later refresh could not be arranged.
- **Moving back.** The plan had a note move back to an old address, with the redirect there removed. A browser that had followed the redirect then gave up with "too many redirects" at both addresses, reproduced in Chromium. A note with an entry number can no longer move back to an address it left (ADR-007 gives the alternatives).
- **A tab left open.** A save now reports the note's entry number and whether its address was chosen, so a tab that was open while the note was published in another stops offering to delete it.
- **History.** The list is read again after a publish or an unpublish, so "Public now" is on the right copy.
- **Tests.** Added: the shorter limit a publish draws on, a note moved while it has a number but is not public, publishing text typed a moment before, and the tab left open.
- **Recorded, not changed.** Under `next start` an unpublished note's stored page can come back after a restart without a build (ADR-007). The framework stores one "not found" per address asked for (ADR-003).
