import fs from "node:fs/promises";
import path from "node:path";

import { eq } from "drizzle-orm";

import type { Database } from "@/db/database";
import { notes, revisions } from "@/db/schema";

import { type NoteFile, parseNoteFile } from "./markdown-file";

/** Sample notes are placeholders. They must never be loaded into the live site's database. */
export function assertSeedAllowed(env: Record<string, string | undefined>): void {
  if (env.NODE_ENV === "production") {
    throw new Error("db:seed loads placeholder notes and refuses to run in production");
  }
}

export async function readSampleFiles(dir: string): Promise<NoteFile[]> {
  const names = (await fs.readdir(dir)).filter((name) => name.endsWith(".md")).sort();
  return Promise.all(
    names.map(async (name) => parseNoteFile(name.slice(0, -3), await fs.readFile(path.join(dir, name), "utf8"))),
  );
}

/**
 * Load sample notes as published notes. A file whose address is already in
 * use is skipped, so running this again changes nothing.
 */
export async function seedSamples(
  db: Database,
  files: NoteFile[],
): Promise<{ created: string[]; skipped: string[] }> {
  const created: string[] = [];
  const skipped: string[] = [];

  for (const file of [...files].sort((a, b) => a.no - b.no)) {
    const added = await db.transaction(async (tx) => {
      const [existing] = await tx.select({ id: notes.id }).from(notes).where(eq(notes.slug, file.slug));
      if (existing) return false;

      const text = {
        title: file.title,
        summary: file.summary,
        topic: file.topic ?? null,
        project: file.project ?? null,
        body: file.body,
      };
      const [note] = await tx
        .insert(notes)
        .values({ ...text, slug: file.slug, sample: true, no: file.no, firstPublishedAt: file.date })
        .returning({ id: notes.id, version: notes.version });
      const [revision] = await tx
        .insert(revisions)
        .values({ ...text, noteId: note.id, reason: "publish", noteVersion: note.version, createdAt: file.date })
        .returning({ id: revisions.id });
      await tx.update(notes).set({ publishedRevisionId: revision.id }).where(eq(notes.id, note.id));
      return true;
    });
    (added ? created : skipped).push(file.slug);
  }
  return { created, skipped };
}
