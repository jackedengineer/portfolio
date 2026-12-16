import http from "node:http";
import https from "node:https";

import { readOrigins } from "@/lib/addresses";

import { type Answer, smokeChecks } from "./checks";

/*
  pnpm smoke <address>

  Checks one of the two live addresses after a deploy, and exits with an error if anything is wrong. The
  two addresses come from NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_BLOG_URL, as in the build.

  SMOKE_CONNECT=127.0.0.1:3210 sends every request to that address, keeping each URL's host in the Host
  header: how the browser tests run it against a local build, since Node cannot resolve *.localhost.
*/

const origins = readOrigins(process.env);
const asked = process.argv[2] ? new URL(process.argv[2]).origin : undefined;
const which = asked === origins.site ? "site" : asked === origins.blog ? "blog" : undefined;
if (which === undefined) {
  console.error(`Give one of the two addresses: pnpm smoke ${origins.site} or pnpm smoke ${origins.blog}`);
  process.exit(2);
}

const connectTo = process.env.SMOKE_CONNECT ? new URL(`http://${process.env.SMOKE_CONNECT}`) : undefined;
const MAX_BODY = 2 * 1024 * 1024;

function get(url: string): Promise<Answer> {
  const target = new URL(url);
  const client = target.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.request(
      target,
      {
        method: "GET",
        headers: { "user-agent": "jackedengineer-smoke", accept: "*/*" },
        // hostname, not host: Node takes the URL's hostname over a host given beside it. TLS still names the real host.
        ...(connectTo ? { hostname: connectTo.hostname, port: connectTo.port, setHost: false, servername: target.hostname } : {}),
        timeout: 15_000,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size <= MAX_BODY) chunks.push(chunk);
        });
        response.on("end", () => {
          const headers = Object.fromEntries(
            Object.entries(response.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : value]),
          );
          resolve({ url, status: response.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString("utf8") });
        });
        response.on("error", reject);
      },
    );
    if (connectTo) request.setHeader("host", target.host);
    request.on("timeout", () => request.destroy(new Error(`${url} did not answer within 15 seconds`)));
    request.on("error", reject);
    request.end();
  });
}

try {
  const checks = await smokeChecks(origins, which, get);
  for (const check of checks) console.log(`${check.ok ? "pass" : "FAIL"}  ${check.name} (${check.detail})`);
  const failures = checks.filter((check) => !check.ok).length;
  console.log(failures === 0 ? `${asked} is working.` : `${failures} check(s) failed on ${asked}.`);
  process.exitCode = failures === 0 ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : `${asked} could not be checked`);
  process.exitCode = 1;
}
