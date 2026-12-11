import type { PublishedNote } from "@/server/notes/types";

/** The entry number as it is printed: 3 becomes "003". */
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

/** The note as plain Markdown, for the ".md" copy and for "Copy as Markdown". */
export function noteAsMarkdown(note: Pick<PublishedNote, "title" | "summary" | "publishedAt" | "body">, url: string): string {
  return `# ${note.title}\n\n${note.summary}\n\n${formatDate(note.publishedAt)} · ${url}\n\n${note.body}\n`;
}
