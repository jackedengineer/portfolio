import { expect, request as playwrightRequest, test } from "@playwright/test";
import { count } from "drizzle-orm";

import { connect } from "@/db/connect";
import { notes } from "@/db/schema";

import { DRAFT_TITLE, OWNER_STATE } from "./data";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const { db, pool } = connect(url);
const noteCount = async () => (await db.select({ total: count() }).from(notes))[0].total;

test.afterAll(() => pool.end());

test.describe("the studio's list of notes", () => {
  test.use({ storageState: OWNER_STATE });

  test("shows every note with its state, drafts included", async ({ page }) => {
    await page.goto("/studio");
    await expect(page.getByRole("heading", { level: 1, name: "Notes" })).toBeVisible();

    const draft = page.getByRole("link", { name: new RegExp(DRAFT_TITLE) });
    await expect(draft).toContainText("Draft");
    const published = page.getByRole("link", { name: /A like is a pull request/ });
    await expect(published).toContainText("Published");
    await expect(published).toContainText("No. 003");
  });

  test("New note starts a draft and opens it", async ({ page, baseURL }) => {
    await page.goto("/studio");
    const before = await noteCount();

    // The click posts a server action. Keep the request, to replay it signed out below.
    const [action] = await Promise.all([
      page.waitForRequest((request) => request.method() === "POST" && request.headers()["next-action"] !== undefined),
      page.getByRole("button", { name: "New note" }).click(),
    ]);
    await expect(page).toHaveURL(/\/studio\/notes\/[0-9a-f-]{36}$/);
    expect(await noteCount()).toBe(before + 1);

    await page.goto("/studio");
    await expect(page.getByRole("link", { name: /Untitled/ }).first()).toContainText("Draft");

    /*
      The same action, with its real id, sent by someone with no session: once
      to the studio's own address and once to pages the request-level guard
      leaves open. None of them may create a note. The framework passes an
      action posted to another page on to the page that owns it, which is
      behind the guard. The action's own check is tested in actions.test.ts.

      The empty storage state is deliberate. Without it this context is given
      the owner's cookie from test.use above, and the replay is not signed out.
    */
    const anonymous = await playwrightRequest.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await anonymous.storageState()).cookies).toEqual([]);
    const headers = {
      "next-action": action.headers()["next-action"],
      "content-type": action.headers()["content-type"] ?? "text/plain;charset=UTF-8",
      accept: "text/x-component",
    };
    for (const path of ["/studio", "/studio/sign-in", "/"]) {
      const response = await anonymous.post(path, { headers, data: action.postData() ?? "[]", maxRedirects: 0 });
      expect(response.headers()["x-action-redirect"] ?? "", path).not.toContain("/studio/notes/");
      expect(await response.text(), path).not.toContain("/studio/notes/");
    }
    const guarded = await anonymous.post("/studio", { headers, data: action.postData() ?? "[]", maxRedirects: 0 });
    expect(guarded.status()).toBe(307);
    expect(guarded.headers().location).toBe("/studio/sign-in");
    expect(await noteCount()).toBe(before + 1);
    await anonymous.dispose();
  });
});
