import type { CDPSession, Page } from "@playwright/test";

import { accessibilityProblems } from "./axe";
import { BLOG, DRAFT_TITLE, E2E_SETUP_TOKEN, OWNER_STATE, SITE } from "./data";
import { blogCookies, expect, leadsTo, test } from "./hosts";

/*
  The whole sign-in story, in order, on one page with one virtual passkey
  device. It runs before every other browser test and leaves behind the
  owner's signed-in session for them to use.
  https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/
*/
test.describe.configure({ mode: "serial" });

let page: Page;
let devtools: CDPSession;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  devtools = await page.context().newCDPSession(page);
  await devtools.send("WebAuthn.enable");
  await devtools.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
});

test.afterAll(async () => {
  await page.context().close();
});

const enrolWith = async (token: string) => {
  await page.goto("/studio/setup");
  await page.getByLabel("Setup token").fill(token);
  await page.getByRole("button", { name: "Create my passkey" }).click();
};

test("the portfolio sends the studio and its sign-in to the blog", async ({ site }) => {
  for (const path of ["/studio", "/studio/sign-in", "/studio/notes/00000000-0000-4000-8000-000000000000", "/api/auth/get-session"]) {
    const response = await site.get(path);
    expect(response.status(), path).toBe(308);
    expect(leadsTo(SITE, response.headers().location), path).toBe(`${BLOG}${path}`);
  }
  // A redirect keeps the method, so a sign-in posted to the portfolio arrives at the blog still saying where it came from.
  const posted = await site.post("/api/auth/passkey/verify-authentication", { data: {} });
  expect(posted.status()).toBe(308);
  expect(leadsTo(SITE, posted.headers().location)).toBe(`${BLOG}/api/auth/passkey/verify-authentication`);
});

test("a signed-out visit to the studio is redirected to sign-in", async ({ blog }) => {
  // A real redirect, sent before any of the page: the guarded layout checks the session first.
  for (const path of ["/studio", "/studio/notes/00000000-0000-4000-8000-000000000000"]) {
    const response = await blog.get(path);
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toContain("/studio/sign-in");
  }

  await page.goto("/studio");
  await expect(page).toHaveURL(/\/studio\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a signed-out POST to a studio address with an action it does not know is refused, not run", async ({ blog }) => {
  // The framework turns away an action id it does not know. A real action sent signed out is refused by
  // its own check, which studio.spec.ts replays.
  const response = await blog.post("/studio", { headers: { "next-action": "0".repeat(40) }, data: "[]" });
  expect(response.status()).toBe(400);
});

test("a wrong setup token is refused", async () => {
  await enrolWith("not-the-setup-token-not-the-setup-token");
  // Scoped to the page's own content: the framework keeps an alert region of its own for announcing navigation.
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("That setup token was not accepted.");
  await expect(page).toHaveURL(/\/studio\/setup$/);

  // The only moment the setup form can be checked: once a passkey exists, the page no longer shows it.
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await accessibilityProblems(page), `at ${width} pixels`).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      `sideways scroll at ${width} pixels`,
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
});

test("the right setup token enrols a passkey and opens the studio", async () => {
  await enrolWith(E2E_SETUP_TOKEN);
  await expect(page).toHaveURL(`${BLOG}/studio`);
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
});

test("the session cookie cannot be read by scripts and is not sent cross-site", async () => {
  const cookie = (await page.context().cookies()).find((c) => c.name.endsWith("session_token"));
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  expect(await page.evaluate(() => document.cookie)).not.toContain("session_token");
});

test("the session cookie belongs to the blog alone, so the portfolio is never sent it", async () => {
  // A cookie with no Domain is kept for exactly the host that set it.
  const cookies = await page.context().cookies();
  expect(cookies.length).toBeGreaterThan(0);
  for (const cookie of cookies) expect(cookie.domain, cookie.name).toBe(new URL(BLOG).hostname);
  expect(await page.context().cookies(SITE)).toEqual([]);

  // And a visit to the portfolio really goes without it.
  const sent = page.waitForRequest(`${SITE}/`);
  await page.goto(`${SITE}/`);
  expect((await sent).headers().cookie ?? "").not.toContain("session_token");
});

test("enrolment is closed once a passkey exists", async ({ blog }) => {
  await page.goto("/studio/setup");
  await expect(page.getByText("Setup is closed: this site already has its passkey.")).toBeVisible();
  await expect(page.getByLabel("Setup token")).toHaveCount(0);

  // Asking the sign-in service directly with the right token is refused too.
  const begin = await blog.post("/api/auth/enrolment/begin", { data: { token: E2E_SETUP_TOKEN } });
  expect(begin.status()).toBe(403);
  expect((await blog.get("/api/auth/passkey/generate-register-options")).status()).toBe(403);
});

test("being signed in is not enough to remove or replace the passkey", async ({ blog }) => {
  // These calls carry the owner's session cookie, as a thief with a copied cookie would.
  const headers = { cookie: await blogCookies(page.context()) };
  const session = await blog.get("/api/auth/get-session", { headers });
  expect(session.ok()).toBe(true);
  expect(await session.json()).not.toBeNull();
  expect((await blog.get("/api/auth/passkey/list-user-passkeys", { headers })).status()).toBe(404);
  expect((await blog.post("/api/auth/passkey/delete-passkey", { headers, data: { id: "any" } })).status()).toBe(404);
  expect((await blog.post("/api/auth/update-user", { headers, data: { name: "Someone else" } })).status()).toBe(404);
  expect((await blog.get("/api/auth/passkey/generate-register-options", { headers })).status()).toBe(403);
});

test("the sign-in service refuses requests that come from another site", async ({ blog }) => {
  const fromElsewhere = { "sec-fetch-site": "cross-site" };
  expect((await blog.get("/api/auth/passkey/generate-authenticate-options", { headers: fromElsewhere })).status()).toBe(403);
  expect((await blog.get("/api/auth/made-up-endpoint")).status()).toBe(404);
});

test("the sign-in service refuses a sign-in that comes from the portfolio's address", async ({ blog }) => {
  // The portfolio is a different origin, and only the blog's is trusted. What a browser sends after the redirect above.
  const fromThePortfolio = { origin: SITE, "sec-fetch-site": "same-site" };
  const answer = await blog.post("/api/auth/passkey/verify-authentication", { headers: fromThePortfolio, data: {} });
  expect(answer.status()).toBe(403);
});

test("signing out ends the session on the server, not just in this browser", async ({ blog }) => {
  const kept = await blogCookies(page.context());
  expect((await blog.get("/studio", { headers: { cookie: kept } })).status()).toBe(200);

  // A draft is opened first, so the browser holds a studio page with unpublished text in it.
  await page.goto("/studio");
  await page.getByRole("link", { name: new RegExp(DRAFT_TITLE) }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(DRAFT_TITLE);
  await page.getByRole("link", { name: "All notes" }).click();

  // A second tab is open on the same draft, with its text on screen.
  const otherTab = await page.context().newPage();
  await otherTab.goto("/studio");
  await otherTab.getByRole("link", { name: new RegExp(DRAFT_TITLE) }).click();
  await expect(otherTab.getByRole("textbox", { name: "Title" })).toHaveValue(DRAFT_TITLE);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/studio\/sign-in$/);

  // Signing out in one tab takes the draft off the screen in the other.
  await expect(otherTab).toHaveURL(/\/studio\/sign-in$/);
  await expect(otherTab.getByRole("textbox", { name: "Title" })).toHaveCount(0);
  await otherTab.close();

  // The framework keeps pages that were left. Signing out has to drop them, so Back cannot show one again.
  await page.goBack();
  await expect(page).toHaveURL(/\/studio\/sign-in$/);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveCount(0);
  expect(await page.evaluate((title) => document.body.innerHTML.includes(title), DRAFT_TITLE)).toBe(false);

  await page.goto("/studio");
  await expect(page).toHaveURL(/\/studio\/sign-in$/);

  // A copy of the cookie taken before sign-out no longer opens the studio.
  expect((await blog.get("/studio", { headers: { cookie: kept } })).status()).toBe(307);
});

test("the passkey signs the owner back in", async () => {
  await page.goto("/studio/sign-in");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL(`${BLOG}/studio`);
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
  await page.context().storageState({ path: OWNER_STATE });
});
