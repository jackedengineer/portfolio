import { parse as parseYaml } from "yaml";
import { z } from "zod";

import { isReserved } from "./slug";

/*
  A note written as a Markdown file with a frontmatter block. Notes live in the
  database; this format is how sample notes are loaded into it.
*/

// Strict, so a mistyped or retired key is an error and not silently ignored.
const frontmatter = z.strictObject({
  /** The entry number shown as "No. 003". */
  no: z.number().int().positive(),
  title: z.string().min(1),
  summary: z.string().min(1),
  date: z.coerce.date(),
  topic: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  /** Every seeded note is marked as a sample whatever this says. Accepted so the files can say so too. */
  sample: z.boolean().optional(),
});

export type NoteFile = z.infer<typeof frontmatter> & {
  /** The file name without ".md". It becomes the note's address. */
  slug: string;
  /** The Markdown after the frontmatter. */
  body: string;
};

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseNoteFile(slug: string, source: string): NoteFile {
  if (!SLUG.test(slug)) throw new Error(`${slug}.md: name the file with lowercase words joined by hyphens`);
  if (isReserved(slug)) throw new Error(`${slug}.md: the site uses that address for its own pages`);
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  if (!match) throw new Error(`${slug}.md has no frontmatter block`);
  const parsed = frontmatter.safeParse(parseYaml(match[1]));
  if (!parsed.success) throw new Error(`${slug}.md: ${z.prettifyError(parsed.error)}`);
  return { ...parsed.data, slug, body: match[2].trim() };
}
