/*
  Runs the built Workers on the Workers runtime locally (`wrangler dev`), the way they run on Cloudflare.
  Build first with `pnpm cf:build`.

    pnpm cf:preview                         uses .env.local, port 8787
    pnpm cf:preview --env-file .env.e2e --port 3210

  The env file supplies the app's settings and DATABASE_URL, which stands in for Hyperdrive.
*/
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs, parseEnv } from "node:util";

/** Every Worker that runs together, the site's first. */
const WORKER_CONFIGS = ["wrangler.jsonc", "workers/render/wrangler.jsonc"];

const { values } = parseArgs({
  options: {
    "env-file": { type: "string", default: ".env.local" },
    port: { type: "string", default: "8787" },
  },
});
const envFile = values["env-file"];
if (!existsSync(envFile)) throw new Error(`${envFile} not found. Copy .env.example to .env.local and fill it in.`);
const databaseUrl = parseEnv(readFileSync(envFile, "utf8")).DATABASE_URL;
if (!databaseUrl) throw new Error(`${envFile} has no DATABASE_URL.`);

const env = { ...process.env, CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: databaseUrl };

// The adapter's tag cache needs its D1 table, and prebuilt pages go into the local R2 bucket.
const populate = spawnSync("opennextjs-cloudflare", ["populateCache", "local"], { env, stdio: "inherit" });
if (populate.status !== 0) process.exit(populate.status ?? 1);

const dev = spawn(
  "wrangler",
  ["dev", ...WORKER_CONFIGS.flatMap((c) => ["-c", c]), "--ip", "127.0.0.1", "--port", values.port, "--env-file", envFile],
  { env, stdio: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => dev.kill(signal));
// Stopped by a signal, there is no exit code: report a failure unless it was asked to stop.
dev.on("exit", (code, signal) => process.exit(code ?? (signal === "SIGINT" || signal === "SIGTERM" ? 0 : 1)));
