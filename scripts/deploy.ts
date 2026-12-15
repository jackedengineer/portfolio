import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { applyAppRole } from "@/db/app-role-apply";
import { connect } from "@/db/connect";
import { databaseTarget } from "@/db/target";
import { readOrigins } from "@/lib/addresses";
import { readDatabaseEnv } from "@/server/env";

import { bundledSecrets, envFiles } from "./deploy-checks";

/*
  pnpm cf:deploy [--build-only | --prebuilt] [--dry-run [--allow-remote-database]]

  Deploys the site, in the order that keeps it working at every step (docs/runbook.md, "Deploying"):
  migrations, the site's database role, the build, the drawing Worker (the site's Worker binds to it), the
  site's Worker with its prebuilt cache, then the smoke test. It stops at the first step that fails, and
  nothing after it runs: a migration that fails deploys nothing. Migrations only ever add
  (src/db/migrations.test.ts), so the Workers already live keep working against a database one step ahead.

  Reads DATABASE_URL (the owner role), NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_BLOG_URL, and Wrangler's
  CLOUDFLARE_API_TOKEN. SMOKE_ADDRESSES (comma-separated) names the addresses to check afterwards; until
  jacked.dev moves to the Worker (task 19), that is the blog's alone.

  CI splits it in two, so the build runs on a machine that holds no secret: --build-only builds and checks
  the build, and needs neither secret; --prebuilt does the rest with the build it is given in .open-next.

  --dry-run still migrates DATABASE_URL, sets up its role and builds, then asks Wrangler to check both
  Workers without uploading anything, and skips the smoke test. It refuses a database on another machine
  unless --allow-remote-database is given.
*/

const { values } = parseArgs({
  options: {
    "build-only": { type: "boolean", default: false },
    prebuilt: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    "allow-remote-database": { type: "boolean", default: false },
  },
});
const dryRun = values["dry-run"];
if (values["build-only"] && values.prebuilt) {
  console.error("--build-only and --prebuilt are the two halves of a deploy; give one or neither.");
  process.exit(1);
}
type Phase = "build" | "release";
const phases: Phase[] = values["build-only"] ? ["build"] : values.prebuilt ? ["release"] : ["build", "release"];

const origins = readOrigins(process.env);
const smokeAddresses = (process.env.SMOKE_ADDRESSES ?? `${origins.blog},${origins.site}`)
  .split(",")
  .map((address) => address.trim())
  .filter(Boolean);

/*
  The two secrets are read here, once, and each is handed only to the step that needs it: the database
  address stays in this process, and the token goes to Wrangler and the adapter's deploy alone. The build
  and the smoke test get neither, so nothing they print or bundle can hold one.
*/
const token = process.env.CLOUDFLARE_API_TOKEN;
const withoutSecrets = { ...process.env };
for (const secret of ["DATABASE_URL", "CLOUDFLARE_API_TOKEN"]) Reflect.deleteProperty(withoutSecrets, secret);
const withToken: Record<string, string> = token === undefined ? {} : { CLOUDFLARE_API_TOKEN: token };

// A build alone touches no database, so it neither needs nor reads the address.
const releasing = phases.includes("release");
const databaseUrl = releasing ? readDatabaseEnv().DATABASE_URL : "";
const target = releasing ? databaseTarget(databaseUrl) : { name: "", host: "", local: true };
if (releasing && dryRun && !target.local && !values["allow-remote-database"]) {
  console.error(
    `A dry run migrates the database it is given, and "${target.name}" is on ${target.host}, not this machine. ` +
      "Add --allow-remote-database if you mean it.",
  );
  process.exit(1);
}

/** Runs a command, its output shown as it runs. It gets this process's settings minus the secrets, plus `env`. */
function run(command: string, args: string[], env: Record<string, string> = {}): boolean {
  return spawnSync(command, args, { stdio: "inherit", env: { ...withoutSecrets, ...env } }).status === 0;
}

/** Placeholder IDs left in a Wrangler config: the resources they name do not exist yet. */
function placeholders(config: string): string[] {
  const text = readFileSync(config, "utf8");
  const found = [...text.matchAll(/"(database_id|id)":\s*"0+(?:-0+)*"/g)].map((match) => `${config}: ${match[1]}`);
  if (!/"account_id"\s*:/.test(text)) found.push(`${config}: account_id`);
  return found;
}

/** The smoke test, tried a second time after a pause: a new version can take a few seconds to reach every location. */
async function smoke(address: string): Promise<boolean> {
  if (run("pnpm", ["-s", "smoke", address])) return true;
  console.log(`\nThe smoke test failed on ${address}. Trying once more in 15 seconds.`);
  await sleep(15_000);
  return run("pnpm", ["-s", "smoke", address]);
}

const steps: { name: string; in: Phase[]; run: () => boolean | Promise<boolean> }[] = [
  {
    name: "check for local settings files",
    in: ["build", "release"],
    run: () => {
      const found = envFiles(".");
      if (found.length === 0) return true;
      console.error(
        `${found.join(", ")} would be built into the Worker. Deploy from a clean clone, or move them out of the ` +
          'project first (docs/runbook.md, "First deploy").',
      );
      return false;
    },
  },
  {
    name: "check the Wrangler configs",
    in: ["release"],
    run: () => {
      const missing = [...placeholders("wrangler.jsonc"), ...placeholders("workers/render/wrangler.jsonc")];
      if (missing.length === 0 || dryRun) return true;
      console.error(`These are not set yet: ${missing.join("; ")}. See docs/runbook.md, "First deploy".`);
      return false;
    },
  },
  {
    name: "apply the migrations",
    in: ["release"],
    run: async () => {
      console.log(`Migrating "${target.name}" on ${target.host}.`);
      const { pool, migrate } = connect(databaseUrl);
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
  {
    // After the migrations, so new tables get their grants. It also undoes anything the role changed about itself.
    name: "set the site's database role",
    in: ["release"],
    run: async () => {
      const { pool } = connect(databaseUrl);
      try {
        const owner = await pool.connect();
        try {
          const results = await applyAppRole((sql) => owner.query(sql));
          for (const result of results.filter((check) => !check.ok)) console.error(`FAIL  ${result.name} (${result.detail})`);
          return results.every((check) => check.ok);
        } finally {
          owner.release();
        }
      } catch (error) {
        console.error(error instanceof Error ? error.message : "The role could not be set up");
        return false;
      } finally {
        await pool.end();
      }
    },
  },
  { name: "build", in: ["build"], run: () => run("pnpm", ["cf:build"]) },
  {
    // Before anything is uploaded, whichever machine built it.
    name: "check the build holds no secrets",
    in: ["build", "release"],
    run: async () => {
      let found: string[];
      try {
        found = await bundledSecrets(".open-next/cloudflare/next-env.mjs");
      } catch {
        console.error("There is no build in .open-next to check.");
        return false;
      }
      if (found.length === 0) return true;
      console.error(`The build put these into the Worker: ${found.join(", ")}. Nothing was uploaded.`);
      return false;
    },
  },
  {
    name: "deploy the drawing Worker",
    in: ["release"],
    run: () => run("wrangler", ["deploy", "-c", "workers/render/wrangler.jsonc", ...(dryRun ? ["--dry-run"] : [])], withToken),
  },
  {
    name: "deploy the site's Worker and its cache",
    in: ["release"],
    // The adapter's deploy fills the remote cache, then runs Wrangler. A dry run calls Wrangler directly:
    // OPEN_NEXT_DEPLOY stops Wrangler from handing a deploy in this project back to the adapter.
    run: () =>
      dryRun
        ? run("wrangler", ["deploy", "-c", "wrangler.jsonc", "--dry-run"], { ...withToken, OPEN_NEXT_DEPLOY: "true" })
        : run("opennextjs-cloudflare", ["deploy"], withToken),
  },
  {
    name: "smoke test",
    in: ["release"],
    run: async () => {
      if (dryRun) return true;
      for (const address of smokeAddresses) {
        if (await smoke(address)) continue;
        console.error('\nThe new version is live and failing. Roll it back: docs/runbook.md, "Rolling back".');
        return false;
      }
      return true;
    },
  },
];

const chosen = steps.filter((step) => step.in.some((phase) => phases.includes(phase)));
for (const [index, step] of chosen.entries()) {
  console.log(`\n[${index + 1}/${chosen.length}] ${step.name}${dryRun ? " (dry run)" : ""}`);
  if (!(await step.run())) {
    const skipped = chosen.slice(index + 1).map((later) => later.name);
    console.error(`\nStopped at "${step.name}".${skipped.length ? ` Not run: ${skipped.join(", ")}.` : ""}`);
    process.exit(1);
  }
}
if (!releasing) console.log("\nBuilt, and the build holds no secrets.");
else if (dryRun) console.log("\nDry run finished: nothing was uploaded.");
else console.log(`\nDeployed, and the smoke test passed on ${smokeAddresses.join(" and ")}.`);
