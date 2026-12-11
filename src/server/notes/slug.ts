const LIMIT = 80;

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
