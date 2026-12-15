/*
  Every address the site writes comes from here: links, canonical addresses, feed and sitemap entries and
  redirects (spec/SPEC-cloudflare-hosting.md, "Two addresses"). The portfolio and the blog are two origins,
  fixed into the build by NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_BLOG_URL, never taken from a request.

  Public pages import this, so it stays free of libraries.
*/

export type Origins = { site: string; blog: string };

type Source = { NEXT_PUBLIC_SITE_URL?: string; NEXT_PUBLIC_BLOG_URL?: string };

function origin(name: keyof Source, value: string | undefined): string {
  if (!value) throw new Error(`${name} is not set`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an origin such as https://example.com`);
  }
  const bare = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  if (!/^https?:$/.test(url.protocol) || !bare) throw new Error(`${name} must be an origin such as https://example.com`);
  return url.origin;
}

/** The two origins, checked. Throws a message that names the setting and what is wrong with it. */
export function readOrigins(source: Source): Origins {
  const site = origin("NEXT_PUBLIC_SITE_URL", source.NEXT_PUBLIC_SITE_URL);
  const blog = origin("NEXT_PUBLIC_BLOG_URL", source.NEXT_PUBLIC_BLOG_URL);
  if (blog === site) throw new Error("NEXT_PUBLIC_BLOG_URL must differ from NEXT_PUBLIC_SITE_URL");
  return { site, blog };
}

/** Every address on the two origins. A note's address is a slug: lowercase words and hyphens, nothing to escape. */
export function addressesFor({ site, blog }: Origins) {
  return {
    site,
    blog,
    home: `${site}/`,
    notes: `${blog}/`,
    note: (slug: string) => `${blog}/${slug}`,
    noteMarkdown: (slug: string) => `${blog}/${slug}.md`,
    feed: `${blog}/feed.xml`,
    llms: `${blog}/llms.txt`,
    studio: `${blog}/studio`,
  };
}

// Written out in full so the build can put the values in place of each process.env read.
export const addresses = addressesFor(
  readOrigins({
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_BLOG_URL: process.env.NEXT_PUBLIC_BLOG_URL,
  }),
);
