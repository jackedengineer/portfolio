import { expect, test } from "@playwright/test";

import { DRAFT_SLUG, DRAFT_TITLE } from "./data";

test.describe("what a reader sees", () => {
  test("the home page lists the four published notes, newest first", async ({ page }) => {
    await page.goto("/");
    const rows = page.locator("#notes a.logrow");
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText("No. 004");
    await expect(rows.last()).toContainText("No. 001");
  });

  test("a note opens from the notes index and shows its text", async ({ page }) => {
    await page.goto("/notes");
    await page.getByRole("link", { name: /A like is a pull request/ }).click();
    await expect(page).toHaveURL(/\/notes\/a-like-is-a-pull-request$/);
    await expect(page.getByRole("heading", { level: 1, name: "A like is a pull request" })).toBeVisible();
    await expect(page.getByText("TL;DR")).toBeVisible();
    await expect(page.getByText("packages/database/src/schema.ts")).toBeVisible();
  });

  test("a note has a plain Markdown copy", async ({ request }) => {
    const response = await request.get("/notes/a-like-is-a-pull-request.md");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/markdown");
    expect(await response.text()).toMatch(/^# A like is a pull request\n/);
  });

  test("a draft is not found at its address, as a page or as Markdown", async ({ request }) => {
    expect((await request.get(`/notes/${DRAFT_SLUG}`)).status()).toBe(404);
    expect((await request.get(`/notes/${DRAFT_SLUG}.md`)).status()).toBe(404);
    expect((await request.get("/notes/never-existed")).status()).toBe(404);
  });

  test("a draft appears in no public list", async ({ request }) => {
    for (const path of ["/", "/notes", "/feed.xml", "/sitemap.xml", "/llms.txt"]) {
      const body = await (await request.get(path)).text();
      expect(body, path).not.toContain(DRAFT_TITLE);
      expect(body, path).not.toContain(DRAFT_SLUG);
    }
  });

  test("the feed and the sitemap list exactly the published notes", async ({ request }) => {
    const feed = await (await request.get("/feed.xml")).text();
    expect(feed.match(/<entry>/g)).toHaveLength(4);
    const sitemap = await (await request.get("/sitemap.xml")).text();
    expect(sitemap.match(/\/notes\/[a-z0-9-]+<\/loc>/g)).toHaveLength(4);
  });
});
