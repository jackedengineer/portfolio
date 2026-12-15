import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bundledSecrets, envFiles } from "./deploy-checks";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "deploy-checks-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("envFiles", () => {
  it("finds every file the adapter would build into the Worker", () => {
    for (const name of [".env", ".env.local", ".env.production", ".env.production.local", ".env.test", "env.ts", ".envrc"]) {
      writeFileSync(path.join(folder, name), "");
    }
    expect(envFiles(folder)).toEqual([".env", ".env.local", ".env.production", ".env.production.local", ".env.test"]);
  });

  it("passes a clean clone, which has only .env.example", () => {
    writeFileSync(path.join(folder, ".env.example"), "DATABASE_URL=\n");
    expect(envFiles(folder)).toEqual([]);
  });
});

describe("bundledSecrets", () => {
  const nextEnv = (content: string) => {
    const file = path.join(folder, "next-env.mjs");
    writeFileSync(file, content);
    return file;
  };

  it("passes a build that bundled nothing, or only public settings", async () => {
    expect(await bundledSecrets(nextEnv('export const production = {};\nexport const development = {};\nexport const test = {};\n'))).toEqual([]);
    expect(await bundledSecrets(nextEnv('export const production = {"NEXT_PUBLIC_SITE_URL":"https://jacked.dev"};\n'))).toEqual([]);
  });

  it("names each secret and its mode, and never its value", async () => {
    const found = await bundledSecrets(
      nextEnv(
        'export const production = {"DATABASE_URL":"postgres://owner:hunter2@db/x","NEXT_PUBLIC_BLOG_URL":"https://blog.jacked.dev"};\n' +
          'export const development = {"BETTER_AUTH_SECRET":"s3cret"};\nexport const test = {};\n',
      ),
    );
    expect(found).toEqual(["DATABASE_URL (production)", "BETTER_AUTH_SECRET (development)"]);
    expect(found.join(" ")).not.toMatch(/hunter2|s3cret/);
  });
});
