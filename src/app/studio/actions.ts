"use server";

import { redirect } from "next/navigation";

import { getDb } from "@/db/client";
import { renderMarkdown } from "@/lib/markdown";
import { SIGN_IN_PATH } from "@/server/auth/paths";
import { currentOwner } from "@/server/auth/session";
import { errorCode, logEvent } from "@/server/log";
import { draftInput, noteRef, previewInput, restoreInput, revisionRef } from "@/server/notes/input";
import {
  createNote,
  deleteNote,
  getRevision,
  listRevisions,
  restoreRevision,
  saveDraft,
} from "@/server/notes/notes";
import type {
  DeleteOutcome,
  PreviewOutcome,
  RestoreOutcome,
  RevisionListOutcome,
  RevisionOutcome,
  SaveOutcome,
} from "@/server/notes/types";

/*
  Every action here checks the session itself, first. The framework runs an
  action by its id on whatever address the request names, so the guard in
  front of /studio does not cover one posted to another page.
  https://nextjs.org/docs/app/guides/authentication#server-actions
*/

/** Start a new draft and open it. */
export async function createNoteAction(): Promise<void> {
  if (!(await currentOwner())) redirect(SIGN_IN_PATH);
  const note = await createNote(getDb(), {});
  logEvent("note.created", { note: note.id });
  redirect(`/studio/notes/${note.id}`);
}

/** Save the editor's text. Autosave calls this, so it answers and never redirects. */
export async function saveDraftAction(input: unknown): Promise<SaveOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = draftInput.safeParse(input);
  if (!parsed.success) {
    // Only the names of the fields at fault are logged. A message could quote the value it objects to.
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))].join(",");
    logEvent("note.save", { outcome: "invalid", fields });
    return { status: "invalid" };
  }

  const { id } = parsed.data;
  try {
    const result = await saveDraft(getDb(), parsed.data);
    if (!result.ok) {
      logEvent("note.save", { note: id, outcome: result.reason });
      return { status: result.reason };
    }
    logEvent("note.save", { note: id, outcome: "saved", version: result.version });
    const { version, savedAt, slug, state } = result;
    return { status: "saved", version, savedAt, slug, state };
  } catch (error) {
    logEvent("note.save", { note: id, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/**
 * Render the editor's text for the preview. It calls the function the public
 * note page calls, so the preview cannot drift from what readers will see.
 */
export async function previewAction(input: unknown): Promise<PreviewOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = previewInput.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  try {
    return { status: "rendered", content: (await renderMarkdown(parsed.data.body)).content };
  } catch (error) {
    logEvent("note.preview", { outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/** The copies kept of a note, for the history panel. */
export async function listRevisionsAction(input: unknown): Promise<RevisionListOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = noteRef.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  try {
    return { status: "listed", revisions: await listRevisions(getDb(), parsed.data.id) };
  } catch (error) {
    logEvent("note.history", { note: parsed.data.id, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/** One kept copy, rendered by the function the public page uses. */
export async function revisionAction(input: unknown): Promise<RevisionOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = revisionRef.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { id, revisionId } = parsed.data;
  try {
    const copy = await getRevision(getDb(), id, revisionId);
    if (!copy) return { status: "not-found" };
    const { content } = await renderMarkdown(copy.body);
    const { reason, at, title, summary } = copy;
    return { status: "found", revision: { id: copy.id, reason, at, title, summary, content } };
  } catch (error) {
    logEvent("note.history", { note: id, revision: revisionId, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/** Put a kept copy's text back into the note. The text it replaces is kept first. */
export async function restoreRevisionAction(input: unknown): Promise<RestoreOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = restoreInput.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { id, revisionId } = parsed.data;
  try {
    const result = await restoreRevision(getDb(), parsed.data);
    const outcome = result.ok ? "restored" : result.reason;
    logEvent("note.restore", { note: id, revision: revisionId, outcome });
    return { status: outcome };
  } catch (error) {
    logEvent("note.restore", { note: id, revision: revisionId, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/** Delete a draft that has never been published. The editor asks "are you sure" before calling this. */
export async function deleteNoteAction(input: unknown): Promise<DeleteOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = noteRef.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { id } = parsed.data;
  try {
    const result = await deleteNote(getDb(), id);
    const outcome = result.ok ? "deleted" : result.reason;
    logEvent("note.delete", { note: id, outcome });
    return { status: outcome };
  } catch (error) {
    logEvent("note.delete", { note: id, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}
