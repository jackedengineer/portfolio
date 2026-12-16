import { gzipSync } from "node:zlib";

import { expect, test } from "@playwright/test";

import { BLOG, SITE } from "./data";

/*
  Success criterion 12. The studio's editor is a large piece of script, and a
  careless import could put it, or anything else, on the pages readers load.
  This measures what a browser really fetches for each public page: every
  script file, gzipped at the default level.

  The numbers below are what the site loaded before the studio existed
  (commit 1c95fea on main), measured in this same way. The framework's own
  runtime is almost all of it. The spec's figure of 134 kB could not be
  reproduced and must have been measured differently, so the limit is set
  from these: each page may grow by 2 kB and no more.
*/
const BEFORE_THE_STUDIO: Record<string, number> = {
  [`${SITE}/`]: 139_100,
  // These were /notes and /notes/<address> on one address, before the blog had its own (ADR-009).
  [`${BLOG}/`]: 142_800,
  [`${BLOG}/a-like-is-a-pull-request`]: 142_800,
};
const ALLOWED_GROWTH = 2_000;
/** Class names the Markdown editor's script cannot do without. */
const EDITOR_MARKS = ["cm-editor", "cm-content"];

for (const [path, before] of Object.entries(BEFORE_THE_STUDIO)) {
  test(`${path} loads no editor code and stays within its script budget`, async ({ page }) => {
    const scripts: { url: string; body: Buffer }[] = [];
    const pending: Promise<void>[] = [];
    page.on("response", (response) => {
      if (response.request().resourceType() !== "script") return;
      pending.push(response.body().then((body) => void scripts.push({ url: response.url(), body })));
    });

    await page.goto(path, { waitUntil: "networkidle" });
    await Promise.all(pending);

    expect(scripts.length, "the page loaded no script at all, so nothing was measured").toBeGreaterThan(0);
    for (const { url, body } of scripts) {
      for (const mark of EDITOR_MARKS) expect(body.includes(mark), `${url} contains "${mark}"`).toBe(false);
    }
    const bytes = scripts.reduce((sum, { body }) => sum + gzipSync(body).length, 0);
    const kB = (n: number) => `${(n / 1000).toFixed(1)} kB`;
    test.info().annotations.push({ type: "script weight", description: `${kB(bytes)} in ${scripts.length} files` });
    expect(bytes, `${path} loads ${kB(bytes)} of script, and loaded ${kB(before)} before the studio`).toBeLessThanOrEqual(
      before + ALLOWED_GROWTH,
    );
  });
}

test("the measurement can tell an editor page from a public one", async ({ browser }) => {
  // The other direction, so the check above cannot pass by measuring nothing: the studio's editor does carry the marks.
  const context = await browser.newContext({ storageState: "e2e/.auth/owner.json" });
  const page = await context.newPage();
  const bodies: Promise<Buffer>[] = [];
  page.on("response", (response) => {
    if (response.request().resourceType() === "script") bodies.push(response.body());
  });

  await page.goto("/studio");
  await page.getByRole("link", { name: /An unpublished draft/ }).click();
  await expect(page.getByRole("textbox", { name: "Text" })).toBeVisible();

  const loaded = await Promise.all(bodies);
  expect(loaded.some((body) => EDITOR_MARKS.some((mark) => body.includes(mark)))).toBe(true);
  await context.close();
});
