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
    ["the same origin twice", { NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_BLOG_URL: `${site}/` }, /must be on different hosts/],
    // Host rules and cookies ignore the port and the scheme, so these would be one site to both.
    ["the same host on another port", { NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_BLOG_URL: `${site}:8443` }, /must be on different hosts/],
    ["the same host on another scheme", { NEXT_PUBLIC_SITE_URL: "http://localhost:3000", NEXT_PUBLIC_BLOG_URL: "https://localhost:3000" }, /must be on different hosts/],
    // Over http the sign-in cookies lose their Secure flag.
    ["http for a public site", { NEXT_PUBLIC_SITE_URL: "http://jacked.dev", NEXT_PUBLIC_BLOG_URL: blog }, /NEXT_PUBLIC_SITE_URL must use https/],
    ["http for a public blog", { NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_BLOG_URL: "http://blog.jacked.dev" }, /NEXT_PUBLIC_BLOG_URL must use https/],
    ["http for a host that only looks local", { NEXT_PUBLIC_SITE_URL: "http://localhost.jacked.dev", NEXT_PUBLIC_BLOG_URL: blog }, /must use https/],
  ])("refuses %s", (_, source, message) => {
    expect(() => readOrigins(source)).toThrow(message);
  });

  it("takes http on this machine, for development and the browser tests", () => {
    const local = { NEXT_PUBLIC_SITE_URL: "http://localhost:3210", NEXT_PUBLIC_BLOG_URL: "http://blog.localhost:3210" };
    expect(readOrigins(local)).toEqual({ site: "http://localhost:3210", blog: "http://blog.localhost:3210" });
  });
});

describe("the request's host", () => {
  // The host picks the route in next.config.ts. A page that read it could be stored once per host, and a
  // redirect built from it would send readers wherever the request said (ADR-009).
  // Header names in any case; the request's own address used whole, as a base, or for its host or origin.
  // Its path and query are fine: the host has already picked the route by then.
  const reads =
    /["'`](?:host|x-forwarded-host|x-forwarded-proto|forwarded)["'`]|headers\.host\b|nextUrl\.(?:host|hostname|origin|protocol)\b|\burl\)\.(?:host|hostname|origin|protocol)\b|,\s*(?:request|req)\.url\s*\)|new URL\(\s*(?:request|req)\.url\s*\)(?!\.(?:pathname|searchParams)\b)/i;

  it.each([
    'headers.get("host")',
    "headers.get('Host')",
    'request.headers.get("X-Forwarded-Host")',
    'request.headers.get("x-forwarded-proto")',
    'request.headers.get("Forwarded")',
    "req.headers.host",
    "request.nextUrl.origin",
    "new URL(request.url).host",
    'new URL("/studio", request.url)',
    "const here = new URL(request.url);",
  ])("would be caught in %s", (code) => {
    expect(reads.test(code)).toBe(true);
  });

  it.each([
    "new URL(request.url).pathname",
    "new URL(request.url).searchParams",
    'request.headers.get("x-forwarded-for")',
    "new URL(settings.studioUrl)",
  ])("is not confused with %s", (code) => {
    expect(reads.test(code)).toBe(false);
  });

  it("is read by no page, route or server code, nor the content they show", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const root = path.resolve(import.meta.dirname, "../..");
    // next.config.ts is left out: it is where the host picks the route, and it sees no request.
    // src/db parses database addresses, whose "host" is the database's.
    const offenders = ["src", "content"].flatMap((folder) =>
      readdirSync(path.join(root, folder), { recursive: true, encoding: "utf8" })
        .map((file) => path.join(folder, file))
        .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
        .filter((file) => !file.startsWith(path.join("src", "db") + path.sep))
        .filter((file) => reads.test(readFileSync(path.join(root, file), "utf8"))),
    );
    expect(offenders).toEqual([]);
  });
});

describe("a note's address", () => {
  // Notes sit at the top of the blog, and the portfolio only links to them. A path written by hand would
  // point at the portfolio, which answers it with a redirect, or nowhere (spec, "Two addresses").
  it("is written by no file but the address module", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const src = path.resolve(import.meta.dirname, "..");
    // A path that starts a string or follows a value: "/notes", "/notes/" + slug, `/notes/${slug}`,
    // `${origin}/md/${file}`. Neither "/studio/notes/<id>" nor an import from "@/server/notes/notes" starts that way.
    const writes = /["'`}]\/(?:notes(?:["'`]|\/["'`]|\/\$\{)|md\/(?:["'`]|\$\{)|feed\.xml["'`]|llms\.txt["'`])/i;
    const offenders = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== path.join("lib", "addresses.ts"))
      .filter((file) => writes.test(readFileSync(path.join(src, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});

