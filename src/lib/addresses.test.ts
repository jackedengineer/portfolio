import { describe, expect, it } from "vitest";

import { addressesFor, readOrigins } from "./addresses";

describe("addressesFor", () => {
  it.each([
    ["local", { site: "http://localhost:3000", blog: "http://blog.localhost:3000" }],
    ["production", { site: "https://jacked.dev", blog: "https://blog.jacked.dev" }],
  ])("builds every address on the %s origins", (_, origins) => {
    const to = addressesFor(origins);
    expect(to.home).toBe(`${origins.site}/`);
    expect(to.notes).toBe(`${origins.blog}/`);
    expect(to.note("a-like-is-a-pull-request")).toBe(`${origins.blog}/a-like-is-a-pull-request`);
    expect(to.noteMarkdown("a-like-is-a-pull-request")).toBe(`${origins.blog}/a-like-is-a-pull-request.md`);
    expect(to.feed).toBe(`${origins.blog}/feed.xml`);
    expect(to.llms).toBe(`${origins.blog}/llms.txt`);
    expect(to.studio).toBe(`${origins.blog}/studio`);
  });
});

describe("readOrigins", () => {
  const site = "https://jacked.dev";
  const blog = "https://blog.jacked.dev";

  it("takes the two origins, with or without a trailing slash", () => {
    expect(readOrigins({ NEXT_PUBLIC_SITE_URL: `${site}/`, NEXT_PUBLIC_BLOG_URL: blog })).toEqual({ site, blog });
  });

  it.each([
    ["a missing blog origin", { NEXT_PUBLIC_SITE_URL: site }, /NEXT_PUBLIC_BLOG_URL is not set/],
    ["an empty one", { NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_BLOG_URL: "" }, /NEXT_PUBLIC_BLOG_URL is not set/],
    ["a missing site origin", { NEXT_PUBLIC_BLOG_URL: blog }, /NEXT_PUBLIC_SITE_URL is not set/],
    ["one with a path", { NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_BLOG_URL: `${site}/blog` }, /NEXT_PUBLIC_BLOG_URL must be an origin/],
    ["one with a query", { NEXT_PUBLIC_SITE_URL: `${site}/?a=1`, NEXT_PUBLIC_BLOG_URL: blog }, /NEXT_PUBLIC_SITE_URL must be an origin/],
    ["one that is not a web address", { NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_BLOG_URL: "blog.jacked.dev" }, /NEXT_PUBLIC_BLOG_URL must be an origin/],
    ["another scheme", { NEXT_PUBLIC_SITE_URL: "ftp://jacked.dev", NEXT_PUBLIC_BLOG_URL: blog }, /NEXT_PUBLIC_SITE_URL must be an origin/],
    ["the same origin twice", { NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_BLOG_URL: `${site}/` }, /NEXT_PUBLIC_BLOG_URL must differ from NEXT_PUBLIC_SITE_URL/],
  ])("refuses %s", (_, source, message) => {
    expect(() => readOrigins(source)).toThrow(message);
  });
});

describe("the request's host", () => {
  // The host picks the route in next.config.ts. A page that read it could be stored once per host, and a
  // redirect built from it would send readers wherever the request said (ADR-009).
  it("is read by no page, route or server code", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const src = path.resolve(import.meta.dirname, "..");
    const reads = /\.get\(\s*["'](?:x-forwarded-)?host["']\s*\)|nextUrl\.(?:host|hostname|origin)\b|\.url\)\.(?:host|hostname|origin)\b/;
    const offenders = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith(`db${path.sep}`))
      .filter((file) => reads.test(readFileSync(path.join(src, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
