import { mkdirSync, writeFileSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

import { BLOG, E2E_SECRET, E2E_SETUP_TOKEN, PORT, SITE } from "./e2e/data";

const databaseUrl = process.env.E2E_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'E2E_DATABASE_URL is not set. Point it at a Postgres database whose name contains "e2e" or "test": the browser tests wipe it.',
  );
}

/*
  The tests run against what is deployed: both Workers, built for production
  and run by the Workers runtime (wrangler dev), on a real Postgres reached
  through a local Hyperdrive. The server command empties the database,
  migrates and seeds it, builds, then starts both Workers.
  https://playwright.dev/docs/test-webserver
*/

/** What the Workers read at run time, test-only values all. They guard nothing but the throwaway database above. */
const testEnv = {
  DATABASE_URL: databaseUrl,
  NEXT_PUBLIC_SITE_URL: SITE,
  NEXT_PUBLIC_BLOG_URL: BLOG,
  BETTER_AUTH_SECRET: E2E_SECRET,
  STUDIO_SETUP_TOKEN: E2E_SETUP_TOKEN,
};

/** wrangler dev reads a Worker's variables from a file. It lives in .wrangler, which git ignores. */
const ENV_FILE = ".wrangler/e2e.env";
mkdirSync(".wrangler", { recursive: true });
writeFileSync(ENV_FILE, `${Object.entries(testEnv).map(([name, value]) => `${name}=${value}`).join("\n")}\n`);
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  // One database is shared, so tests that write to it must not overlap.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? "github" : "list",
  // The studio is on the blog, and most tests are about the studio. Public pages name their host in full.
  use: { baseURL: BLOG, trace: "off" },
  projects: [
    // Enrols the owner's passkey once and saves the signed-in session for the other tests.
    { name: "enrol", testMatch: "**/auth.setup.ts", use: { ...devices["Desktop Chrome"] } },
    { name: "chromium", dependencies: ["enrol"], use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: `pnpm e2e:prepare && pnpm cf:build && pnpm cf:preview --env-file ${ENV_FILE} --port ${PORT}`,
    url: SITE,
    reuseExistingServer: false,
    timeout: 600_000,
    // The build reads the two origins, and the database step reads E2E_DATABASE_URL.
    env: { ...testEnv, E2E_DATABASE_URL: databaseUrl, NEXT_TELEMETRY_DISABLED: "1" },
  },
});
