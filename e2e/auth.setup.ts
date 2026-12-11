import { type CDPSession, expect, type Page, test } from "@playwright/test";

import { E2E_SETUP_TOKEN, OWNER_STATE } from "./data";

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
  const response = await request.get("/studio", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toContain("/studio/sign-in");

  await page.goto("/studio");
  await expect(page).toHaveURL(/\/studio\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a signed-out request that tries to change something is redirected, not run", async ({ request }) => {
  const response = await request.post("/studio", { maxRedirects: 0, headers: { "next-action": "0".repeat(40) }, data: "[]" });
  expect(response.status()).toBe(307);
});

test("a wrong setup token is refused", async () => {
  await enrolWith("not-the-setup-token-not-the-setup-token");
  // Scoped to the page's own content: the framework keeps an alert region of its own for announcing navigation.
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("That setup token was not accepted.");
  await expect(page).toHaveURL(/\/studio\/setup$/);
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
  await expect(page.getByText("Enrolment is closed: a passkey already exists.")).toBeVisible();
  await expect(page.getByLabel("Setup token")).toHaveCount(0);

  // Asking the sign-in service directly with the right token is refused too.
  const direct = await request.get(`/api/auth/passkey/generate-register-options?context=${E2E_SETUP_TOKEN}`);
  expect(direct.status()).toBe(403);
});

test("signing out ends the session", async () => {
  await page.goto("/studio");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/studio\/sign-in$/);
  await page.goto("/studio");
  await expect(page).toHaveURL(/\/studio\/sign-in$/);
});

test("the passkey signs the owner back in", async () => {
  await page.goto("/studio/sign-in");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
  await page.context().storageState({ path: OWNER_STATE });
});
