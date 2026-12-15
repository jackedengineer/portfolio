import { type CDPSession, expect, type Page, test } from "@playwright/test";

import { accessibilityProblems } from "./axe";
import { DRAFT_TITLE, E2E_SETUP_TOKEN, OWNER_STATE } from "./data";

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

test("a signed-out visit to the studio is redirected to sign-in", async ({ request }) => {
  // A real redirect, sent before any of the page: the guarded layout checks the session first.
  for (const path of ["/studio", "/studio/notes/00000000-0000-4000-8000-000000000000"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toContain("/studio/sign-in");
  }

  await page.goto("/studio");
  await expect(page).toHaveURL(/\/studio\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a signed-out POST to a studio address with an action it does not know is refused, not run", async ({ request }) => {
  // The framework turns away an action id it does not know. A real action sent signed out is refused by
  // its own check, which studio.spec.ts replays.
  const response = await request.post("/studio", { maxRedirects: 0, headers: { "next-action": "0".repeat(40) }, data: "[]" });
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
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
});

test("the session cookie cannot be read by scripts and is not sent cross-site", async () => {
  const cookie = (await page.context().cookies()).find((c) => c.name.endsWith("session_token"));
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  expect(await page.evaluate(() => document.cookie)).not.toContain("session_token");
});

test("enrolment is closed once a passkey exists", async ({ request }) => {
  await page.goto("/studio/setup");
  await expect(page.getByText("Setup is closed: this site already has its passkey.")).toBeVisible();
  await expect(page.getByLabel("Setup token")).toHaveCount(0);

  // Asking the sign-in service directly with the right token is refused too.
  const begin = await request.post("/api/auth/enrolment/begin", { data: { token: E2E_SETUP_TOKEN } });
  expect(begin.status()).toBe(403);
  expect((await request.get("/api/auth/passkey/generate-register-options")).status()).toBe(403);
});

test("being signed in is not enough to remove or replace the passkey", async () => {
  // These calls carry the owner's session cookie, as a thief with a copied cookie would.
  const asOwner = page.request;
  expect((await asOwner.get("/api/auth/get-session")).ok()).toBe(true);
  expect((await asOwner.get("/api/auth/passkey/list-user-passkeys")).status()).toBe(404);
  expect((await asOwner.post("/api/auth/passkey/delete-passkey", { data: { id: "any" } })).status()).toBe(404);
  expect((await asOwner.post("/api/auth/update-user", { data: { name: "Someone else" } })).status()).toBe(404);
  expect((await asOwner.get("/api/auth/passkey/generate-register-options")).status()).toBe(403);
});

test("the sign-in service refuses requests that come from another site", async ({ request }) => {
  const fromElsewhere = { "sec-fetch-site": "cross-site" };
  expect((await request.get("/api/auth/passkey/generate-authenticate-options", { headers: fromElsewhere })).status()).toBe(403);
  expect((await request.get("/api/auth/made-up-endpoint")).status()).toBe(404);
});

test("signing out ends the session on the server, not just in this browser", async ({ request }) => {
  const kept = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  expect((await request.get("/studio", { headers: { cookie: kept }, maxRedirects: 0 })).status()).toBe(200);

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
  expect((await request.get("/studio", { headers: { cookie: kept }, maxRedirects: 0 })).status()).toBe(307);
});

test("the passkey signs the owner back in", async () => {
  await page.goto("/studio/sign-in");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
  await page.context().storageState({ path: OWNER_STATE });
});
