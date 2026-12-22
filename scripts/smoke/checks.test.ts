import { describe, expect, it } from "vitest";

import { type Answer, type Get, smokeChecks } from "./checks";

const origins = { site: "https://jacked.dev", blog: "https://blog.jacked.dev" };
const NOTE = `${origins.blog}/a-like-is-a-pull-request`;

const SECURE = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'self'; script-src 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cross-origin-opener-policy": "same-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

const page = (body = "<html></html>") => ({ status: 200, headers: SECURE, body });
const to = (location: string, status = 308) => ({ status, headers: { location }, body: "" });

/** The live site as the spec describes it. Anything not listed is not found. */
function healthySite(): Record<string, Omit<Answer, "url">> {
  return {
    [`${origins.site}/`]: page(),
    [`${origins.site}/robots.txt`]: { status: 200, headers: {}, body: `Sitemap: ${origins.site}/sitemap.xml` },
    [`${origins.site}/llms.txt`]: { status: 200, headers: {}, body: "# jacked.dev" },
    [`${origins.site}/notes`]: to(`${origins.blog}/`),
    [`${origins.site}/feed.xml`]: to(`${origins.blog}/feed.xml`),
    [`${origins.site}/studio`]: to(`${origins.blog}/studio`),
    ["https://www.jacked.dev/"]: to(`${origins.site}/`),
    ["http://jacked.dev/"]: to(`${origins.site}/`, 301),
    [`${origins.blog}/`]: page(),
    [`${origins.blog}/robots.txt`]: { status: 200, headers: {}, body: `Disallow: /studio\nSitemap: ${origins.blog}/sitemap.xml` },
    [`${origins.blog}/sitemap.xml`]: { status: 200, headers: {}, body: "<urlset/>" },
    [`${origins.blog}/feed.xml`]: {
      status: 200,
      headers: { "content-type": "application/atom+xml; charset=utf-8" },
      body: `<feed><link href="${origins.blog}/feed.xml" rel="self"/><entry><link rel="alternate" href="${NOTE}"/></entry></feed>`,
    },
    [NOTE]: page(`<link rel="canonical" href="${NOTE}"/>`),
    [`${NOTE}.md`]: { status: 200, headers: { "content-type": "text/markdown; charset=utf-8" }, body: "# A like" },
    [`${origins.blog}/notes/a-like-is-a-pull-request`]: to("/a-like-is-a-pull-request"),
    [`${origins.blog}/studio`]: to("/studio/sign-in", 307),
    [`${origins.blog}/api/auth/get-session`]: { status: 200, headers: {}, body: "null" },
    ["http://blog.jacked.dev/"]: to(`${origins.blog}/`, 301),
  };
}

function serve(answers: Record<string, Omit<Answer, "url">>): Get {
  return async (url) => ({ url, ...(answers[url] ?? { status: 404, headers: {}, body: "" }) });
}

const failed = (checks: { name: string; ok: boolean }[]) => checks.filter((check) => !check.ok).map((check) => check.name);

describe("smokeChecks", () => {
  it.each(["site", "blog"] as const)("passes a healthy %s", async (which) => {
    const checks = await smokeChecks(origins, which, serve(healthySite()));
    expect(failed(checks)).toEqual([]);
    expect(checks.length).toBeGreaterThan(6);
  });

  it("fails a page without its security headers, and names them", async () => {
    const answers = healthySite();
    answers[`${origins.site}/`] = { status: 200, headers: { "content-type": "text/html" }, body: "" };
    const checks = await smokeChecks(origins, "site", serve(answers));
    expect(failed(checks)).toEqual(["/ carries the security headers"]);
    expect(checks.find((check) => !check.ok)?.detail).toContain("Content-Security-Policy");
  });

  it("fails a redirect that stays on the portfolio, even when its path is right", async () => {
    const answers = healthySite();
    answers[`${origins.site}/notes`] = to("/");
    expect(failed(await smokeChecks(origins, "site", serve(answers)))).toEqual(["/notes redirects once to the blog"]);
  });

  it("fails a temporary redirect where a permanent one belongs", async () => {
    const answers = healthySite();
    answers["https://www.jacked.dev/"] = to(`${origins.site}/`, 307);
    expect(failed(await smokeChecks(origins, "site", serve(answers)))).toEqual(["www redirects once to this address"]);
  });

  it("fails a site that answers plain http", async () => {
    const answers = healthySite();
    answers["http://blog.jacked.dev/"] = page();
    expect(failed(await smokeChecks(origins, "blog", serve(answers)))).toEqual(["http:// redirects once to https://"]);
  });

  it("fails a note whose canonical address is elsewhere", async () => {
    const answers = healthySite();
    answers[NOTE] = page(`<link rel="canonical" href="${origins.site}/notes/a-like-is-a-pull-request"/>`);
    expect(failed(await smokeChecks(origins, "blog", serve(answers)))).toEqual(["its canonical address is its own"]);
  });

  it("fails a studio that lets a signed-out visit in", async () => {
    const answers = healthySite();
    answers[`${origins.blog}/studio`] = page();
    expect(failed(await smokeChecks(origins, "blog", serve(answers)))).toEqual(["the studio sends a signed-out visit to sign-in"]);
  });

  it("passes a blog with nothing published yet, and says so", async () => {
    const answers = healthySite();
    answers[`${origins.blog}/feed.xml`] = { ...answers[`${origins.blog}/feed.xml`], body: "<feed></feed>" };
    const checks = await smokeChecks(origins, "blog", serve(answers));
    expect(failed(checks)).toEqual([]);
    expect(checks.find((check) => check.name === "a published note answers")?.detail).toBe("none published yet");
  });

  it("fails a feed whose newest note is somewhere else, without asking that address for anything", async () => {
    const elsewhere = "https://elsewhere.example/a-like-is-a-pull-request";
    const answers = healthySite();
    answers[`${origins.blog}/feed.xml`] = { ...answers[`${origins.blog}/feed.xml`], body: `<feed><entry><link href="${elsewhere}"/></entry></feed>` };
    const asked: string[] = [];
    const checks = await smokeChecks(origins, "blog", async (url) => {
      asked.push(url);
      return serve(answers)(url);
    });
    expect(failed(checks)).toEqual(["the newest note is on the blog"]);
    expect(asked).not.toContain(elsewhere);
  });

  it("asks only for what it reads: every request is to one of the site's own addresses", async () => {
    const asked: string[] = [];
    const answers = serve(healthySite());
    await smokeChecks(origins, "blog", async (url) => {
      asked.push(url);
      return answers(url);
    });
    for (const url of asked) expect(url).toMatch(/^https?:\/\/(www\.)?(blog\.)?jacked\.dev\//);
  });
});
