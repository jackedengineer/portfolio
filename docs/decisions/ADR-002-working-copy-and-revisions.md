# ADR-002: A working copy on the note, frozen copies as revisions

Status: accepted

Date: 2026-12-11

## Context

A published note must be editable without readers seeing half-finished text, and every note needs a history that can be restored. Autosave writes about once a second while typing.

## Decision

The `note` row is the working copy. A `revision` row is a frozen copy of the text, written on publish, before a restore, and at most once every ten minutes of editing.

The copy kept while editing holds the text a save is about to replace, not the text it brings. It is written when the newest copy of any kind is more than ten minutes old, the outgoing text is not blank, and the newest copy does not already hold it. The first version kept the incoming text. Review showed what that loses: after a break, the first keystroke's save was "due", so the copy held one new character and the last text of the previous sitting was in no copy at all.

A note is public exactly when `published_revision_id` is set, and readers are served that revision's text. There is no status column. A check constraint requires a published note to have an entry number and a first-published date. The pointer is a two-column foreign key on the revision's id and note id, so a note can only publish one of its own revisions. The public reads also require the revision to have been written by a publish.

The entry number is given at first publish and never taken away, so unpublishing and republishing keeps "No. 005".

Each save carries the note's `version`, and so does a delete. The row is locked for the length of the change, and the change is made only if the version still matches, which is how a stale browser tab is refused.

A save whose text is exactly what is stored writes nothing and answers "saved" with the current version, whatever version it names. That makes a save safe to send twice. The editor needs it: when a save reaches the database and its answer is lost on the way back, the editor sends the same text again, and without this rule its own first save would refuse the second as out of date.

## Alternatives considered

- **Every save is a revision, and the note points at the newest.** One model instead of two, and history is complete. Rejected because a writing session would add hundreds of rows per note and need pruning rules before it had any users.
- **A status column beside the pointer.** Two facts that must agree. A derived state cannot disagree with itself.
- **Publishing copies the text into `published_*` columns on the note.** No join for public reads, but no history either.

## Consequences

- Public reads join `note` to `revision`. With tens of notes and a cache in front, the cost is nothing.
- "Has unpublished changes" is derived: the note's version differs from its published revision's `note_version`.
- A revision's reason is text with a check constraint, not a Postgres enum, because an enum cannot lose a value once it has one.
- The history shows the 500 newest copies of a note. Older ones stay in the database and have no screen yet.
- The note and the revision point at each other. A note is created first and published later, so the cycle never has to be inserted in one statement.
