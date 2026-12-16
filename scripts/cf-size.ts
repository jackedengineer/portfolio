/*
  Fails if a built Worker is over its size budget, or if the site's Worker carries the Markdown libraries,
  which belong to the drawing Worker alone (ADR-005). Run after `pnpm cf:build`.
  Workers Paid allows 10 MiB per Worker after compression; Wrangler bundles each Worker the way a deploy
  would (`--dry-run --outdir`) and this measures the compressed size of what it would upload.
*/
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const MiB = 1024 * 1024;
const BUDGET = 10 * MiB;

/*
  Text that survives bundling and minifying, from the parser (unified, micromark), the syntax trees (mdast)
  and the highlighter (Shiki and its grammars). Any of it in the site's Worker means a Markdown library was
  bundled into it.
*/
const MARKDOWN_LIBRARIES = ["without `parser`", "micromark", "mdast", "ShikiError", "scopeName"];

/** Each Worker, the configuration that builds it, and text its bundle must not contain. */
const WORKERS = [
  { name: "jacked", config: "wrangler.jsonc", mustNotContain: MARKDOWN_LIBRARIES },
  { name: "jacked-render", config: "workers/render/wrangler.jsonc", mustNotContain: [] },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

let failed = false;
for (const worker of WORKERS) {
  const outdir = mkdtempSync(join(tmpdir(), `cf-size-${worker.name}-`));
  try {
    const run = spawnSync("wrangler", ["deploy", "--dry-run", "--outdir", outdir, "-c", worker.config], { encoding: "utf8" });
    if (run.status !== 0) {
      process.stderr.write(run.stdout + run.stderr);
      throw new Error(`wrangler could not bundle ${worker.name}`);
    }
    const uploaded = files(outdir).filter((f) => !f.endsWith(".map") && !f.endsWith("README.md"));
    const compressed = uploaded.reduce((sum, f) => sum + gzipSync(readFileSync(f)).length, 0);
    const over = compressed > BUDGET;
    failed ||= over;
    console.log(`${worker.name}: ${(compressed / MiB).toFixed(2)} MiB compressed, budget ${BUDGET / MiB} MiB${over ? " — OVER" : ""}`);
    const code = uploaded.filter((f) => f.endsWith(".js") || f.endsWith(".mjs")).map((f) => readFileSync(f, "utf8"));
    const found = worker.mustNotContain.filter((marker) => code.some((text) => text.includes(marker)));
    if (found.length > 0) {
      failed = true;
      console.log(`${worker.name}: carries Markdown libraries, found ${found.map((m) => JSON.stringify(m)).join(", ")}`);
    }
  } finally {
    rmSync(outdir, { recursive: true, force: true });
  }
}
if (failed) process.exit(1);
