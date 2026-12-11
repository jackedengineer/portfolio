import { parse as parseYaml } from "yaml";
import { z } from "zod";

/*
  A note written as a Markdown file with a frontmatter block. Notes live in the
  database; this format is how sample notes are loaded into it.
*/

const frontmatter = z.object({
  /** The entry number shown as "No. 003". */
  no: z.number().int().positive(),
  title: z.string().min(1),
  summary: z.string().min(1),
  date: z.coerce.date(),
  topic: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  /** A placeholder entry. Shown with a "Sample" tag until it is replaced. */
  sample: z.boolean().default(false),
  /** Visible while developing, left out of the built site. */
  draft: z.boolean().default(false),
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
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  if (!match) throw new Error(`${slug}.md has no frontmatter block`);
  const parsed = frontmatter.safeParse(parseYaml(match[1]));
  if (!parsed.success) throw new Error(`${slug}.md: ${z.prettifyError(parsed.error)}`);
  return { ...parsed.data, slug, body: match[2].trim() };
}
