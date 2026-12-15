import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { connect } from "@/db/connect";
import { databaseTarget } from "@/db/target";
import { readOrigins } from "@/lib/addresses";
import { readDatabaseEnv } from "@/server/env";

/*
  pnpm cf:deploy [--dry-run]

  Deploys the site, in the order that keeps it working at every step (docs/runbook.md, "Deploying"):
  migrations, the build, the drawing Worker (the site's Worker binds to it), the site's Worker with its
  prebuilt cache, then the smoke test. It stops at the first step that fails, and nothing after it runs: a
  migration that fails deploys nothing. Migrations only ever add (spec), so the Workers already live keep
  working against a database one step ahead of them.

  Reads DATABASE_URL (the owner role), NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_BLOG_URL, and Wrangler's
  CLOUDFLARE_API_TOKEN. SMOKE_ADDRESSES (comma-separated) names the addresses to check afterwards; until
  jacked.dev moves to the Worker (task 19), that is the blog's alone.

  --dry-run still applies the migrations to DATABASE_URL and builds, then asks Wrangler to check both
  Workers without uploading anything, and skips the smoke test.
*/

const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });
const dryRun = values["dry-run"];

const origins = readOrigins(process.env);
const smokeAddresses = (process.env.SMOKE_ADDRESSES ?? `${origins.blog},${origins.site}`)
  .split(",")
  .map((address) => address.trim())
  .filter(Boolean);

/** Runs a command with this process's settings, its output shown as it runs. */
function run(command: string, args: string[], env: Record<string, string> = {}): boolean {
  return spawnSync(command, args, { stdio: "inherit", env: { ...process.env, ...env } }).status === 0;
}

/** Placeholder IDs left in a Wrangler config: the resources they name do not exist yet. */
function placeholders(config: string): string[] {
  const text = readFileSync(config, "utf8");
  const found = [...text.matchAll(/"(database_id|id)":\s*"0+(?:-0+)*"/g)].map((match) => `${config}: ${match[1]}`);
  if (!/"account_id"\s*:/.test(text)) found.push(`${config}: account_id`);
  return found;
}

const steps: { name: string; run: () => boolean | Promise<boolean> }[] = [
  {
    name: "check the Wrangler configs",
    run: () => {
      const missing = [...placeholders("wrangler.jsonc"), ...placeholders("workers/render/wrangler.jsonc")];
      if (missing.length === 0 || dryRun) return true;
      console.error(`These are not set yet: ${missing.join("; ")}. See docs/runbook.md, "First deploy".`);
      return false;
    },
  },
  {
    name: "apply the migrations",
    run: async () => {
      const url = readDatabaseEnv().DATABASE_URL;
      const target = databaseTarget(url);
      console.log(`Migrating "${target.name}" on ${target.host}.`);
      const { pool, migrate } = connect(url);
      try {
        await migrate();
        return true;
      } catch (error) {
        // Drizzle's error holds the statement that failed and, as its cause, Postgres's reason. Neither holds
        // connection details.
        const reason = error instanceof Error && error.cause instanceof Error ? error.cause.message : undefined;
        console.error(error instanceof Error ? error.message : "A migration failed");
        if (reason) console.error(`Postgres says: ${reason}`);
        return false;
      } finally {
        await pool.end();
      }
    },
  },
  { name: "build", run: () => run("pnpm", ["cf:build"]) },
  {
    name: "deploy the drawing Worker",
    run: () => run("wrangler", ["deploy", "-c", "workers/render/wrangler.jsonc", ...(dryRun ? ["--dry-run"] : [])]),
  },
  {
    name: "deploy the site's Worker and its cache",
    // The adapter's deploy fills the remote cache, then runs Wrangler. A dry run calls Wrangler directly:
    // OPEN_NEXT_DEPLOY stops Wrangler from handing a deploy in this project back to the adapter.
    run: () =>
      dryRun
        ? run("wrangler", ["deploy", "-c", "wrangler.jsonc", "--dry-run"], { OPEN_NEXT_DEPLOY: "true" })
        : run("opennextjs-cloudflare", ["deploy"]),
  },
  {
    name: "smoke test",
    run: () => dryRun || smokeAddresses.every((address) => run("pnpm", ["-s", "smoke", address])),
  },
];

for (const [index, step] of steps.entries()) {
  console.log(`\n[${index + 1}/${steps.length}] ${step.name}${dryRun ? " (dry run)" : ""}`);
  if (!(await step.run())) {
    const skipped = steps.slice(index + 1).map((later) => later.name);
    console.error(`\nStopped at "${step.name}".${skipped.length ? ` Not run: ${skipped.join(", ")}.` : ""}`);
    process.exit(1);
  }
}
console.log(dryRun ? "\nDry run finished: nothing was uploaded." : `\nDeployed, and the smoke test passed on ${smokeAddresses.join(" and ")}.`);
