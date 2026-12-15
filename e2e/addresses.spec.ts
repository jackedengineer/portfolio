import type { APIRequestContext } from "@playwright/test";

import { BLOG, DRAFT_SLUG, PORT, SITE, WWW } from "./data";
import { expect, test } from "./hosts";

/*
  Every row of the two address tables in spec/SPEC-cloudflare-hosting.md ("Two addresses"), on localhost
  (the portfolio), blog.localhost (the blog) and www.localhost. The rules are in next.config.ts (ADR-009).
*/
const NOTE = "a-like-is-a-pull-request";
const TITLE = "A like is a pull request";

/**
  Asks `from` once and expects one permanent redirect to exactly `to`, which then answers without another.
  A redirect within one host may come back as a path, so the Location is read as a browser would.
*/
async function redirectsOnce(client: APIRequestContext, from: string, path: string, to: string, then: APIRequestContext) {
  const response = await client.get(path);
  expect(response.status(), path).toBe(308);
  expect(new URL(response.headers().location, from).href, path).toBe(to);
  const target = new URL(to);
  const landed = await then.get(`${target.pathname}${target.search}`);
  expect(landed.status(), `${path} → ${to}`).toBe(200);
}

/** The addresses listed in a sitemap. */
async function locations(client: APIRequestContext) {
  const response = await client.get("/sitemap.xml");
  expect(response.status()).toBe(200);
  return [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
}

test.describe("jacked.dev, the portfolio", () => {
  test("/ is the home page, with the work and the latest notes", async ({ site }) => {
    const response = await site.get("/");
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain("I ship products");
  });

  test("its robots.txt names its own sitemap, which lists only the home page", async ({ site }) => {
    const robots = await (await site.get("/robots.txt")).text();
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    expect(await locations(site)).toEqual([`${SITE}/`]);
  });

  test("/llms.txt is the same text as the blog's", async ({ site, blog }) => {
    const here = await site.get("/llms.txt");
    expect(here.status()).toBe(200);
    expect(await here.text()).toBe(await (await blog.get("/llms.txt")).text());
  });

  for (const [path, to] of [
    ["/notes", `${BLOG}/`],
    [`/notes/${NOTE}`, `${BLOG}/${NOTE}`],
    [`/notes/${NOTE}.md`, `${BLOG}/${NOTE}.md`],
    [`/md/${NOTE}.md`, `${BLOG}/${NOTE}.md`],
    ["/feed.xml", `${BLOG}/feed.xml`],
  ]) {
    test(`${path} redirects once to the blog`, async ({ site, blog }) => {
      await redirectsOnce(site, SITE, path, to, blog);
    });
  }

  test("a note's old address opens the note on the blog in the browser", async ({ page }) => {
    await page.goto(`${SITE}/notes/${NOTE}`);
    await expect(page).toHaveURL(`${BLOG}/${NOTE}`);
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  });
});

test.describe("www.jacked.dev", () => {
  test("redirects every path to the portfolio, keeping the path and the query", async ({ www, site }) => {
    await redirectsOnce(www, WWW, "/", `${SITE}/`, site);
    const response = await www.get("/notes?from=www");
    expect(response.status()).toBe(308);
    expect(response.headers().location).toBe(`${SITE}/notes?from=www`);
  });

  test("lands on the portfolio in the browser", async ({ page }) => {
    await page.goto(`${WWW}/`);
    await expect(page).toHaveURL(`${SITE}/`);
  });
});

test.describe("blog.jacked.dev, the blog", () => {
  test("/ is the notes list", async ({ blog, page }) => {
    const response = await blog.get("/");
    expect(response.status()).toBe(200);
    await page.goto(`${BLOG}/`);
    await expect(page.getByRole("heading", { level: 1, name: "Notes" })).toBeVisible();
  });

  test("/<address> is the note, and an unknown or unpublished one is not found", async ({ blog, page }) => {
    await page.goto(`${BLOG}/${NOTE}`);
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
    expect((await blog.get("/never-existed")).status()).toBe(404);
    expect((await blog.get(`/${DRAFT_SLUG}`)).status()).toBe(404);
  });

  test("/<address>.md is the note's Markdown copy", async ({ blog }) => {
    const response = await blog.get(`/${NOTE}.md`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/markdown");
    expect(await response.text()).toMatch(new RegExp(`^# ${TITLE}\\n`));
    expect((await blog.get(`/${DRAFT_SLUG}.md`)).status()).toBe(404);
  });

  test("/feed.xml and /llms.txt are the feed and the index for language models", async ({ blog }) => {
    const feed = await blog.get("/feed.xml");
    expect(feed.status()).toBe(200);
    expect(await feed.text()).toContain("<feed");
    const llms = await blog.get("/llms.txt");
    expect(llms.status()).toBe(200);
    expect(await llms.text()).toContain(TITLE);
  });

  test("its robots.txt keeps crawlers out of the studio and names its own sitemap", async ({ blog }) => {
    const robots = await blog.get("/robots.txt");
    expect(robots.status()).toBe(200);
    const text = await robots.text();
    expect(text).toContain("Disallow: /studio");
    expect(text).toContain("Disallow: /api/");
    expect(text).toContain(`Sitemap: ${BLOG}/sitemap.xml`);
  });

  test("its sitemap lists the notes list and every published note, at their blog addresses", async ({ blog }) => {
    const listed = await locations(blog);
    expect(listed[0]).toBe(`${BLOG}/`);
    expect(listed).toContain(`${BLOG}/${NOTE}`);
    expect(listed).toHaveLength(5);
    for (const address of listed) expect(address).toMatch(new RegExp(`^${BLOG}/[a-z0-9-]*$`));
  });

  test("/studio and /api/auth answer as they do today", async ({ blog }) => {
    const studio = await blog.get("/studio");
    expect(studio.status()).toBe(307);
    expect(studio.headers().location).toMatch(/\/studio\/sign-in/);
    expect((await blog.get("/api/auth/get-session")).status()).toBe(200);
  });

  for (const [path, to] of [
    ["/notes", `${BLOG}/`],
    [`/notes/${NOTE}`, `${BLOG}/${NOTE}`],
    [`/notes/${NOTE}.md`, `${BLOG}/${NOTE}.md`],
    [`/md/${NOTE}.md`, `${BLOG}/${NOTE}.md`],
  ]) {
    test(`${path} redirects once to the address without /notes`, async ({ blog }) => {
      await redirectsOnce(blog, BLOG, path, to, blog);
    });
  }
});

test("a redirect's target is fixed at build time, whatever the request says about itself", async ({ playwright }) => {
  // The same Worker, asked with a different port and forwarding headers in the request.
  const client = await playwright.request.newContext({
    baseURL: `http://127.0.0.1:${PORT}`,
    extraHTTPHeaders: { host: "localhost:9999", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" },
    maxRedirects: 0,
  });
  const response = await client.get(`/notes/${NOTE}`);
  expect(response.status()).toBe(308);
  expect(response.headers().location).toBe(`${BLOG}/${NOTE}`);
  await client.dispose();
});
