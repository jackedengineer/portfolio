import { BLOG, DRAFT_TITLE, OWNER_STATE, SITE } from "./data";
import { blogCookies, expect, test } from "./hosts";

const ON_THE_SITE = ["/", "/llms.txt", "/no-such-page"];
const ON_THE_BLOG = ["/", "/a-like-is-a-pull-request", "/a-like-is-a-pull-request.md", "/feed.xml", "/studio/sign-in", "/api/auth/get-session", "/no-such-page"];

test("every response carries the security headers", async ({ site, blog }) => {
  const asked = [...ON_THE_SITE.map((path) => [site, path] as const), ...ON_THE_BLOG.map((path) => [blog, path] as const)];
  for (const [client, path] of asked) {
    const headers = (await client.get(path)).headers();
    expect(headers["content-security-policy"], path).toContain("default-src 'self'");
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(headers["strict-transport-security"], path).toBe("max-age=31536000; includeSubDomains");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"], path).toBe("camera=(), microphone=(), geolocation=()");
    expect(headers["cross-origin-opener-policy"], path).toBe("same-origin");
  }
});

test("the site's script files are kept by the browser and not sniffed", async ({ page, site }) => {
  // On Cloudflare these come straight from static assets, past next.config.ts, so public/_headers sets them.
  await page.goto(`${SITE}/`);
  const script = await page.locator('script[src*="/_next/static/"]').first().getAttribute("src");
  expect(script, "the page loads no script from /_next/static/").toBeTruthy();
  const headers = (await site.get(script!)).headers();
  expect(headers["cache-control"]).toMatch(/max-age=31536000/);
  expect(headers["cache-control"]).toContain("immutable");
  expect(headers["x-content-type-options"]).toBe("nosniff");
});

test.describe("under the script policy", () => {
  test.use({ storageState: OWNER_STATE });

  test("the public pages and the studio run without a violation", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (message) => {
      if (/content security policy/i.test(message.text())) violations.push(message.text());
    });
    page.on("pageerror", (error) => violations.push(String(error)));

    for (const [path, heading] of [
      [`${SITE}/`, /I ship products/],
      [`${BLOG}/`, "Notes"],
      [`${BLOG}/a-like-is-a-pull-request`, "A like is a pull request"],
      ["/studio/sign-in", "Sign in"],
      // "Notes" is the signed-in studio's heading: landing on the sign-in page here would fail.
      ["/studio", "Notes"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
    // The copy button is the one script-driven control on a public page.
    await page.goto(`${BLOG}/a-like-is-a-pull-request`);
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByRole("button", { name: /Copied|Couldn't copy/ }).first()).toBeVisible();

    expect(violations).toEqual([]);
  });

  test("a signed-in studio page may not be stored by the browser or anything between", async ({ page, blog }) => {
    await page.goto("/studio");
    await page.getByRole("link", { name: new RegExp(DRAFT_TITLE) }).click();
    await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(DRAFT_TITLE);

    // The list and a draft with unpublished text, asked for with the owner's cookie.
    for (const path of ["/studio", new URL(page.url()).pathname]) {
      const response = await blog.get(path, { headers: { cookie: await blogCookies(page.context()) } });
      expect(response.status(), path).toBe(200);
      expect(response.headers()["cache-control"], path).toContain("no-store");
    }
  });
});
