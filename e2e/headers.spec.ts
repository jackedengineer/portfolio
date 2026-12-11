import { expect, test } from "@playwright/test";

import { OWNER_STATE } from "./data";

const PATHS = ["/", "/notes", "/notes/a-like-is-a-pull-request", "/notes/a-like-is-a-pull-request.md", "/feed.xml", "/studio/sign-in", "/api/auth/get-session", "/no-such-page"];

test("every response carries the security headers", async ({ request }) => {
  for (const path of PATHS) {
    const headers = (await request.get(path)).headers();
    expect(headers["content-security-policy"], path).toContain("default-src 'self'");
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(headers["strict-transport-security"], path).toBe("max-age=31536000; includeSubDomains");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"], path).toBe("camera=(), microphone=(), geolocation=()");
  }
});

test.describe("under the script policy", () => {
  test.use({ storageState: OWNER_STATE });

  test("the public pages and the studio run without a violation", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (message) => {
      if (/content security policy/i.test(message.text())) violations.push(message.text());
    });
    page.on("pageerror", (error) => violations.push(String(error)));

    for (const path of ["/", "/notes/a-like-is-a-pull-request", "/studio/sign-in", "/studio"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    // The copy button is the one script-driven control on a public page.
    await page.goto("/notes/a-like-is-a-pull-request");
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByRole("button", { name: /Copied|Couldn't copy/ }).first()).toBeVisible();

    expect(violations).toEqual([]);
  });
});
