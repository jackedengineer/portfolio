import fs from "node:fs/promises";
import path from "node:path";
import { cache } from "react";

import { type NoteFile, parseNoteFile } from "@/server/notes/markdown-file";

/*
  The public pages still read notes from Markdown files here. They move to the
  database in the next changes, and this loader goes away with them.
*/

const NOTES_DIR = path.join(process.cwd(), "content", "samples");

export type Note = NoteFile & { minutes: number };

export function parseNote(slug: string, source: string): Note {
  const file = parseNoteFile(slug, source);
  const words = file.body.split(/\s+/).filter(Boolean).length;
  return { ...file, minutes: Math.max(1, Math.round(words / 220)) };
}

/** Every note that should be visible, newest entry first. */
export const getNotes = cache(async (): Promise<Note[]> => {
  const files = (await fs.readdir(NOTES_DIR)).filter((f) => f.endsWith(".md"));
  const notes = await Promise.all(
    files.map(async (file) => {
      return parseNote(file.slice(0, -3), await fs.readFile(path.join(NOTES_DIR, file), "utf8"));
    }),
  );
  const visible = process.env.NODE_ENV === "production" ? notes.filter((n) => !n.draft) : notes;
  const numbers = new Set<number>();
  for (const note of visible) {
    if (numbers.has(note.no)) throw new Error(`Two notes share the number ${note.no}`);
    numbers.add(note.no);
  }
  return visible.sort((a, b) => b.no - a.no);
});

export async function getNote(slug: string): Promise<Note | undefined> {
  return (await getNotes()).find((n) => n.slug === slug);
}

export function noteNumber(no: number): string {
  return String(no).padStart(3, "0");
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatDate(date: Date): string {
  return dateFormat.format(date);
}

/** The note as plain Markdown, for the ".md" twin and for "Copy as Markdown". */
export function noteAsMarkdown(note: Note, url: string): string {
  return `# ${note.title}\n\n${note.summary}\n\n${formatDate(note.date)} · ${url}\n\n${note.body}\n`;
}
