# ADR-002: A working copy on the note, frozen copies as revisions

Status: accepted

Date: 2026-12-11

## Context

A published note must be editable without readers seeing half-finished text, and every note needs a history that can be restored. Autosave writes about once a second while typing.

## Decision

The `note` row is the working copy. A `revision` row is a frozen copy of the text, written on publish, before a restore, and at most once every ten minutes of editing.

A note is public exactly when `published_revision_id` is set, and readers are served that revision's text. There is no status column. A check constraint requires a published note to have an entry number and a first-published date. The pointer is a two-column foreign key on the revision's id and note id, so a note can only publish one of its own revisions. The public reads also require the revision to have been written by a publish.

The entry number is given at first publish and never taken away, so unpublishing and republishing keeps "No. 005".

Each save carries the note's `version`. The database updates the row only if the version still matches, which is how a stale browser tab is refused.

## Alternatives considered

- **Every save is a revision, and the note points at the newest.** One model instead of two, and history is complete. Rejected because a writing session would add hundreds of rows per note and need pruning rules before it had any users.
- **A status column beside the pointer.** Two facts that must agree. A derived state cannot disagree with itself.
- **Publishing copies the text into `published_*` columns on the note.** No join for public reads, but no history either.

## Consequences

- Public reads join `note` to `revision`. With tens of notes and a cache in front, the cost is nothing.
- "Has unpublished changes" is derived: the note's version differs from its published revision's `note_version`.
- A revision's reason is text with a check constraint, not a Postgres enum, because an enum cannot lose a value once it has one.
- The note and the revision point at each other. A note is created first and published later, so the cycle never has to be inserted in one statement.
