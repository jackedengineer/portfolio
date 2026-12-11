import { z } from "zod";

/*
  Ids are branded so a revision id cannot be passed where a note id is expected.
  An id from the browser gets its brand by being parsed here. An id read from
  the database already has it, because the schema's columns carry these types.
*/
export const noteId = z.uuid().brand<"NoteId">();
export type NoteId = z.infer<typeof noteId>;

export const revisionId = z.uuid().brand<"RevisionId">();
export type RevisionId = z.infer<typeof revisionId>;
