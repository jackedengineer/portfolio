"use server";

import { revalidateTag, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { getDb } from "@/db/client";
import type { NoteId } from "@/db/ids";
import { RENDER_BUDGET_MS } from "@/lib/markdown-shared";
import { SIGN_IN_PATH } from "@/server/auth/paths";
import { currentOwner } from "@/server/auth/session";
import { errorCode, logEvent } from "@/server/log";
import {
  addressInput,
  deleteInput,
  draftInput,
  noteRef,
  previewInput,
  publishInput,
  restoreInput,
  revisionRef,
} from "@/server/notes/input";
import {
  changeAddress,
  createNote,
  deleteNote,
  getNote,
  getRevision,
  listRevisions,
  publishNote,
  restoreRevision,
  saveDraft,
  unpublishNote,
} from "@/server/notes/notes";
import { slugify } from "@/server/notes/slug";
import { PUBLISH_BUDGET_MS, renderForStudio } from "@/server/notes/studio-render";
import { NOTES_TAG } from "@/server/notes/tag";
import type {
  AddressOutcome,
  DeleteOutcome,
  PreviewOutcome,
  PublishOutcome,
  RestoreOutcome,
  RevisionListOutcome,
  RevisionOutcome,
  SaveOutcome,
  UnpublishOutcome,
} from "@/server/notes/types";

/*
  Every action here checks the session itself, first. Nothing stands in front
  of the studio, and the framework runs an action by its id on whatever
  address the request names, so a page's own check does not cover one posted
  to another page. actions.test.tsx holds every action to it.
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
    const { version, savedAt, slug, state, no, addressChosen } = result;
    return { status: "saved", version, savedAt, slug, state, no, addressChosen };
  } catch (error) {
    logEvent("note.save", { note: id, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/** Render the editor's text for the preview. Nothing is stored. */
export async function previewAction(input: unknown): Promise<PreviewOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = previewInput.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  return renderForStudio(parsed.data.body);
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
    const drawn = await renderForStudio(copy.body);
    if (drawn.status === "failed") return { status: "failed" };
    const { reason, at, title, summary } = copy;
    const content = drawn.status === "rendered" ? drawn.content : null;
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

  const parsed = deleteInput.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { id } = parsed.data;
  try {
    const result = await deleteNote(getDb(), parsed.data);
    const outcome = result.ok ? "deleted" : result.reason;
    logEvent("note.delete", { note: id, outcome });
    return { status: outcome };
  } catch (error) {
    logEvent("note.delete", { note: id, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/**
 * How long after a change the public pages are told to rebuild once more:
 * later than a page's text is allowed to take to draw, with two seconds over.
 */
const REFRESH_AGAIN_AFTER_MS = RENDER_BUDGET_MS + 2_000;

/**
 * Tell every cached public read to rebuild: the note page, the lists, the
 * feed, the sitemap and the Markdown copy all carry the one tag. Each is
 * rebuilt on its next request, with no deploy.
 *
 * Once is not enough. A page that was being rebuilt at the moment of the
 * change read the note as it was, and is stored when it finishes: after the
 * refresh, so it looks newer than the change it missed. The browser tests
 * found this as a note that stayed public after it was unpublished. So the
 * pages are refreshed again, after the response, when such a rebuild has had
 * time to finish. Until then that one page shows the note as it was.
 *
 * There is one later refresh because the framework sends one: a refresh asked
 * for in `after` waits until all the work left there is done, however early
 * it was asked for.
 *
 * The change is stored by the time this runs, so this never throws. A host
 * that cannot arrange the later refresh is logged, and the action still
 * answers with what happened.
 * https://nextjs.org/docs/app/api-reference/functions/updateTag
 * https://nextjs.org/docs/app/api-reference/functions/revalidateTag
 * https://nextjs.org/docs/app/api-reference/functions/after
 */
function refreshPublicPages(note: NoteId) {
  try {
    updateTag(NOTES_TAG);
    after(async () => {
      await new Promise((resolve) => setTimeout(resolve, REFRESH_AGAIN_AFTER_MS));
      // Nothing stale may be served from here on: the next request waits for the rebuild.
      revalidateTag(NOTES_TAG, { expire: 0 });
    });
  } catch (error) {
    logEvent("notes.refresh", { note, outcome: "failed", code: errorCode(error) });
  }
}

/** Make the note's stored text public. The editor saves first, so the version it names is the text on screen. */
export async function publishAction(input: unknown): Promise<PublishOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = publishInput.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { id, baseVersion } = parsed.data;
  const refused = (outcome: Exclude<PublishOutcome["status"], "published" | "incomplete">): PublishOutcome => {
    logEvent("note.publish", { note: id, outcome });
    return { status: outcome };
  };
  try {
    const note = await getNote(getDb(), id);
    if (!note) return refused("not-found");
    if (note.version !== baseVersion) return refused("conflict");
    /*
      Drawn here first, on a shorter limit than a public page has. A note that
      cannot be drawn in time is turned away now, with the owner watching, and
      never becomes a public page that fails for a reader. Publishing names the
      same version, so the text drawn is the text that goes public.
    */
    const drawn = await renderForStudio(note.body, PUBLISH_BUDGET_MS);
    if (drawn.status !== "rendered") return refused(drawn.status);

    const result = await publishNote(getDb(), parsed.data);
    if (!result.ok) {
      logEvent("note.publish", { note: id, outcome: result.reason });
      return result.reason === "incomplete" ? { status: "incomplete", missing: result.missing } : { status: result.reason };
    }
    refreshPublicPages(id);
    logEvent("note.publish", { note: id, outcome: "published", no: result.no });
    return { status: "published", no: result.no };
  } catch (error) {
    logEvent("note.publish", { note: id, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/** Take the note away from readers. The editor asks "are you sure" before calling this. */
export async function unpublishAction(input: unknown): Promise<UnpublishOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = noteRef.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { id } = parsed.data;
  try {
    const result = await unpublishNote(getDb(), id);
    const outcome = result.ok ? "unpublished" : result.reason;
    if (result.ok) refreshPublicPages(id);
    logEvent("note.unpublish", { note: id, outcome });
    return { status: outcome };
  } catch (error) {
    logEvent("note.unpublish", { note: id, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}

/**
 * Give the note the address the owner typed, tidied into lowercase words and
 * hyphens. The address is never logged: a draft's is made from its title.
 */
export async function changeAddressAction(input: unknown): Promise<AddressOutcome> {
  if (!(await currentOwner())) return { status: "signed-out" };

  const parsed = addressInput.safeParse(input);
  const slug = parsed.success ? slugify(parsed.data.address) : "";
  if (!parsed.success || slug === "") return { status: "invalid" };
  const { id } = parsed.data;
  try {
    const result = await changeAddress(getDb(), { id, slug });
    logEvent("note.address", { note: id, outcome: result.ok ? "moved" : result.reason });
    if (!result.ok) return { status: result.reason };
    refreshPublicPages(id);
    return { status: "moved", slug: result.slug };
  } catch (error) {
    logEvent("note.address", { note: id, outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}
