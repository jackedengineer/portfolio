"use server";

import { redirect } from "next/navigation";

import { getDb } from "@/db/client";
import { SIGN_IN_PATH } from "@/server/auth/paths";
import { currentOwner } from "@/server/auth/session";
import { logEvent } from "@/server/log";
import { createNote } from "@/server/notes/notes";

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
