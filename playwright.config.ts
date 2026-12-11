import { defineConfig, devices } from "@playwright/test";

const PORT = 3210;

const databaseUrl = process.env.E2E_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'E2E_DATABASE_URL is not set. Point it at a Postgres database whose name contains "e2e" or "test": the browser tests wipe it.',
  );
}

/*
  The tests run against the production build on a real Postgres. The server
  command empties the database, migrates and seeds it before building, because
  the build reads the database.
  https://playwright.dev/docs/test-webserver
*/
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  // One database is shared, so tests that write to it must not overlap.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm e2e:prepare && pnpm build && pnpm exec next start -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      E2E_DATABASE_URL: databaseUrl,
      DATABASE_URL: databaseUrl,
      NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
