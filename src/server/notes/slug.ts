const LIMIT = 80;

/**
 * The blog's top-level routes. A note sits at the top of the blog, so a note
 * at one of these addresses would be hidden by the route. slug.test.ts reads
 * src/app and fails if a route is missing here.
 */
const RESERVED = new Set(["api", "blog", "md", "notes", "studio"]);

/** Whether the site uses this address for its own pages, so no note may have it. */
export function isReserved(slug: string): boolean {
  return RESERVED.has(slug);
}

/**
 * The address for a title: lowercase words joined by hyphens, at most 80
 * characters, cut at a word boundary. Returns "" when the title has no letter
 * or digit to build one from.
 */
export function slugify(title: string): string {
  const words = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  let slug = "";
  for (const word of words) {
    const longer = slug === "" ? word : `${slug}-${word}`;
    if (longer.length > LIMIT) break;
    slug = longer;
  }
  return slug === "" && words.length > 0 ? words[0].slice(0, LIMIT) : slug;
}
