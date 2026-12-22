import { BLOG, DRAFT_SLUG, DRAFT_TITLE, SITE } from "./data";
import { askFor, expect, test } from "./hosts";

const NOTE = "a-like-is-a-pull-request";

test.describe("what a reader sees", () => {
  test("the home page lists the four published notes, newest first", async ({ page }) => {
    await page.goto(`${SITE}/`);
    const rows = page.locator("#notes a.logrow");
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText("No. 004");
    await expect(rows.last()).toContainText("No. 001");
  });

  test("the portfolio offers the contact email and shows nothing left unfilled", async ({ page }) => {
    await page.goto(`${SITE}/`);
    const email = page.locator("#contact").getByRole("link", { name: "Email trainwithchirag@gmail.com" });
    await expect(email).toHaveAttribute("href", "mailto:trainwithchirag@gmail.com");
    await expect(page.locator("main")).not.toContainText(/\[(?:YOUR EMAIL|PDF|kg)\]/);
    // No résumé and no lifts yet, so neither the link nor the table is there at all.
    await expect(page.locator("#contact").getByText("Résumé")).toHaveCount(0);
    await expect(page.locator("#about table")).toHaveCount(0);
  });

  test("every note link on the portfolio names the note's address on the blog", async ({ page }) => {
    await page.goto(`${SITE}/`);
    const links = page.locator(`a[href*="/notes"], a[href^="${BLOG}/"]`);
    const hrefs = await links.evaluateAll((all) => all.map((link) => link.getAttribute("href") ?? ""));
    expect(hrefs.length).toBeGreaterThan(4);
    for (const href of hrefs) expect(href).toMatch(new RegExp(`^${BLOG}/(?:[a-z0-9-]+|feed\\.xml)?$`));
  });

  test("a note link on the portfolio opens the note on the blog in one step", async ({ page }) => {
    await page.goto(`${SITE}/`);
    const opened = page.waitForResponse((response) => response.url() === `${BLOG}/${NOTE}`);
    await page.locator("#notes").getByRole("link", { name: /A like is a pull request/ }).click();
    expect((await opened).request().redirectedFrom()).toBeNull();
    await expect(page).toHaveURL(`${BLOG}/${NOTE}`);
    await expect(page.getByRole("heading", { level: 1, name: "A like is a pull request" })).toBeVisible();
  });

  test("a note opens from the notes list and shows its text", async ({ page }) => {
    await page.goto(`${BLOG}/`);
    await page.getByRole("link", { name: /A like is a pull request/ }).click();
    await expect(page).toHaveURL(`${BLOG}/${NOTE}`);
    await expect(page.getByRole("heading", { level: 1, name: "A like is a pull request" })).toBeVisible();
    await expect(page.getByText("TL;DR")).toBeVisible();
    await expect(page.getByText("packages/database/src/schema.ts")).toBeVisible();
  });

  test("the Notes tab is the current page on the list, and only the current section on a note", async ({ page }) => {
    const notes = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Notes" });
    await page.goto(`${BLOG}/`);
    await expect(notes).toHaveAttribute("aria-current", "page");
    await page.goto(`${BLOG}/${NOTE}`);
    await expect(notes).toHaveAttribute("aria-current", "true");
  });

  test("a page that is not there is titled so, on either address", async ({ page }) => {
    for (const address of [`${SITE}/never-existed`, `${BLOG}/never-existed`]) {
      await page.goto(address);
      await expect(page.getByRole("heading", { level: 1 })).toContainText("never logged");
      await expect(page, address).toHaveTitle(/^Not found · /);
    }
  });

  test("a note's canonical address is on the blog", async ({ blog }) => {
    const html = await (await blog.get(`/${NOTE}`)).text();
    expect(html).toContain(`<link rel="canonical" href="${BLOG}/${NOTE}"/>`);
    expect(html).toContain(`<link rel="alternate" type="text/markdown" href="${BLOG}/${NOTE}.md"/>`);
  });

  test("every page names the feed, the notes list and a note included", async ({ site, blog }) => {
    // A page's own alternate links replace the layout's, so each page that has some must name the feed too.
    const feed = `<link rel="alternate" type="application/atom+xml" href="${BLOG}/feed.xml"/>`;
    for (const [client, path] of [[site, "/"], [blog, "/"], [blog, `/${NOTE}`]] as const) {
      expect(await (await client.get(path)).text(), path).toContain(feed);
    }
  });

  test("a note has a plain Markdown copy", async ({ blog }) => {
    const response = await blog.get(`/${NOTE}.md`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/markdown");
    expect(await response.text()).toMatch(/^# A like is a pull request\n/);
  });

  test("a draft is not found at its address, as a page or as Markdown", async ({ blog }) => {
    expect((await blog.get(`/${DRAFT_SLUG}`)).status()).toBe(404);
    expect((await blog.get(`/${DRAFT_SLUG}.md`)).status()).toBe(404);
    expect((await blog.get("/never-existed")).status()).toBe(404);
  });

  test("a draft appears in no public list", async ({ site, blog }) => {
    for (const [client, path] of [
      [site, "/"],
      [site, "/sitemap.xml"],
      [site, "/llms.txt"],
      [blog, "/"],
      [blog, "/feed.xml"],
      [blog, "/sitemap.xml"],
      [blog, "/llms.txt"],
    ] as const) {
      const response = await client.get(path);
      expect(response.status(), path).toBe(200);
      const body = await response.text();
      expect(body, path).not.toContain(DRAFT_TITLE);
      expect(body, path).not.toContain(DRAFT_SLUG);
    }
  });

  test("every address in the feed and in llms.txt is on the blog, and answers", async ({ site, blog }) => {
    const feed = await (await blog.get("/feed.xml")).text();
    const inFeed = [...feed.matchAll(/(?:href="|<id>)([^"<]+)/g)].map((match) => match[1]);
    const inIndex: string[] = [];
    for (const client of [site, blog]) {
      const index = await (await client.get("/llms.txt")).text();
      inIndex.push(...[...index.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]));
    }
    // The feed's own address; the notes list as the feed's link and id; each of four notes as a link and an id.
    expect(inFeed).toHaveLength(1 + 2 + 8);
    // Four Markdown copies, in each address's llms.txt.
    expect(inIndex).toHaveLength(8);
    for (const address of new Set([...inFeed, ...inIndex])) {
      expect(address).toMatch(new RegExp(`^${BLOG}/`));
      expect((await askFor({ site, blog }, address)).status(), address).toBe(200);
    }
  });

  test("the feed and the blog's sitemap list exactly the published notes, at their blog addresses", async ({ blog }) => {
    const feed = await (await blog.get("/feed.xml")).text();
    expect(feed.match(/<entry>/g)).toHaveLength(4);
    expect(feed.match(new RegExp(`<id>${BLOG}/[a-z0-9-]+</id>`, "g"))).toHaveLength(4);
    const sitemap = await (await blog.get("/sitemap.xml")).text();
    expect(sitemap.match(new RegExp(`<loc>${BLOG}/[a-z0-9-]+</loc>`, "g"))).toHaveLength(4);
  });
});
