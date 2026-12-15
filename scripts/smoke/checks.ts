import type { Origins } from "@/lib/addresses";

/*
  What a deploy must still do, asked of the live site over HTTP (spec/SPEC-cloudflare-hosting.md, success
  criteria 6 and 7). It reads no data and changes nothing: every request is a GET, and redirects are looked
  at, not followed. The browser tests check the same things in depth; this checks that the deploy works.
*/

/** `url` is the address asked for; a relative redirect is read against it. Header names are lowercase. */
export type Answer = { url: string; status: number; headers: Record<string, string | undefined>; body: string };
export type Get = (url: string) => Promise<Answer>;
export type Check = { name: string; ok: boolean; detail: string };

type Expect = (name: string, ok: boolean, detail: string) => void;

const HTML = /^text\/html\b/;

/** Checks for one of the two addresses. `which` says which one `origins` names it as. */
export async function smokeChecks(origins: Origins, which: "site" | "blog", get: Get): Promise<Check[]> {
  const checks: Check[] = [];
  const expect: Expect = (name, ok, detail) => checks.push({ name, ok, detail });
  const origin = origins[which];
  const https = origin.startsWith("https:");

  const home = await get(`${origin}/`);
  expect("/ answers with a page", home.status === 200 && HTML.test(home.headers["content-type"] ?? ""), describe(home));
  securityHeaders(home, https, expect);

  if (which === "site") await site(origins, get, expect);
  else await blog(origins, get, expect);

  if (https) {
    const plain = await get(`http://${new URL(origin).host}/`);
    expect("http:// redirects once to https://", isRedirectTo(plain, `${origin}/`), describe(plain));
  }
  return checks;
}

async function site({ site, blog }: Origins, get: Get, expect: Expect) {
  const robots = await get(`${site}/robots.txt`);
  expect("robots.txt names this address's sitemap", robots.status === 200 && robots.body.includes(`Sitemap: ${site}/sitemap.xml`), describe(robots));
  const llms = await get(`${site}/llms.txt`);
  expect("/llms.txt answers", llms.status === 200, describe(llms));

  for (const [path, to] of [
    ["/notes", `${blog}/`],
    ["/feed.xml", `${blog}/feed.xml`],
    ["/studio", `${blog}/studio`],
  ]) {
    const answer = await get(`${site}${path}`);
    expect(`${path} redirects once to the blog`, isRedirectTo(answer, to), describe(answer));
  }

  const www = new URL(site);
  www.hostname = `www.${www.hostname}`;
  const fromWww = await get(`${www.origin}/`);
  expect("www redirects once to this address", isRedirectTo(fromWww, `${site}/`), describe(fromWww));
}

async function blog({ blog }: Origins, get: Get, expect: Expect) {
  const robots = await get(`${blog}/robots.txt`);
  const keepsOut = robots.body.includes("Disallow: /studio");
  expect(
    "robots.txt keeps crawlers out of the studio and names this address's sitemap",
    robots.status === 200 && keepsOut && robots.body.includes(`Sitemap: ${blog}/sitemap.xml`),
    describe(robots),
  );
  const sitemap = await get(`${blog}/sitemap.xml`);
  expect("the sitemap answers", sitemap.status === 200, describe(sitemap));

  const feed = await get(`${blog}/feed.xml`);
  expect("the feed answers", feed.status === 200 && /atom\+xml/.test(feed.headers["content-type"] ?? ""), describe(feed));

  // The newest note in the feed. The site may have none published yet, which is not a failure.
  const newest = [...feed.body.matchAll(/<entry>[\s\S]*?<link[^>]*href="([^"]+)"/g)].map((match) => match[1])[0];
  if (newest === undefined) {
    expect("a published note answers", true, "none published yet");
  } else if (!newest.startsWith(`${blog}/`)) {
    // Not fetched: the test asks only the site's own addresses for anything.
    expect("the newest note is on the blog", false, newest);
  } else {
    const note = await get(newest);
    expect("the newest note answers on the blog", note.status === 200, `${newest}: ${describe(note)}`);
    expect("its canonical address is its own", note.body.includes(`<link rel="canonical" href="${newest}"/>`), newest);
    const markdown = await get(`${newest}.md`);
    expect("its Markdown copy answers", markdown.status === 200 && /^text\/markdown\b/.test(markdown.headers["content-type"] ?? ""), describe(markdown));
    const slug = newest.slice(`${blog}/`.length);
    const old = await get(`${blog}/notes/${slug}`);
    expect("its old address redirects once to it", isRedirectTo(old, newest), describe(old));
  }

  const missing = await get(`${blog}/smoke-test-no-such-note`);
  expect("an address with no note is not found", missing.status === 404, describe(missing));

  const studio = await get(`${blog}/studio`);
  const toSignIn = studio.status === 307 && location(studio) === `${blog}/studio/sign-in`;
  expect("the studio sends a signed-out visit to sign-in", toSignIn, describe(studio));
  const session = await get(`${blog}/api/auth/get-session`);
  expect("the sign-in service answers", session.status === 200, describe(session));
}

function securityHeaders(answer: Answer, https: boolean, expect: Expect) {
  const has = (name: string, value?: RegExp) => {
    const got = answer.headers[name.toLowerCase()];
    return got !== undefined && (value === undefined || value.test(got));
  };
  const missing = [
    ["Content-Security-Policy", /default-src 'self'/],
    ["X-Content-Type-Options", /^nosniff$/],
    ["X-Frame-Options", /^DENY$/],
    ["Referrer-Policy", undefined],
    ["Cross-Origin-Opener-Policy", /^same-origin$/],
    ...(https ? ([["Strict-Transport-Security", /max-age=\d{7,}/]] as const) : []),
  ]
    .filter(([name, value]) => !has(name as string, value as RegExp | undefined))
    .map(([name]) => name);
  expect("/ carries the security headers", missing.length === 0, missing.length === 0 ? "all present" : `missing ${missing.join(", ")}`);
}

/** Where a redirect points, made absolute against the address that answered it. */
function location(answer: Answer): string | undefined {
  const to = answer.headers.location;
  return to === undefined ? undefined : new URL(to, answer.url).href;
}

/** A permanent redirect, in one step, to exactly `to`. */
function isRedirectTo(answer: Answer, to: string): boolean {
  return (answer.status === 301 || answer.status === 308) && location(answer) === to;
}

function describe(answer: Answer): string {
  return answer.headers.location ? `${answer.status} to ${answer.headers.location}` : String(answer.status);
}
