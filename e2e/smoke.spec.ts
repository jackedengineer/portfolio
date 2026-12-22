import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect, test } from "@playwright/test";

import { BLOG, PORT, SITE } from "./data";

const run = promisify(execFile);

/*
  The smoke test is what a deploy runs against the live site (docs/runbook.md, "Deploying"). Here it runs
  against this build, so a smoke test that has drifted from the site fails here first, not after a deploy.
*/
async function smoke(address: string) {
  return run("pnpm", ["-s", "smoke", address], {
    env: { ...process.env, NEXT_PUBLIC_SITE_URL: SITE, NEXT_PUBLIC_BLOG_URL: BLOG, SMOKE_CONNECT: `127.0.0.1:${PORT}` },
    timeout: 60_000,
  });
}

for (const address of [SITE, BLOG]) {
  test(`the smoke test passes on ${address}`, async () => {
    // On failure the command's own lines say which check failed, so they go in the message.
    const { stdout = "", stderr = "" } = await smoke(address).catch((error: { stdout?: string; stderr?: string }) => error);
    expect(stdout, `${stdout}${stderr}`).toContain(`${address} is working.`);
    expect(stdout).not.toContain("FAIL");
  });
}

test("the smoke test refuses an address that is neither of the two", async () => {
  await expect(smoke("http://elsewhere.localhost:3210")).rejects.toMatchObject({ code: 2 });
});
