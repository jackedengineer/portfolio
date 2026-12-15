import { type APIRequestContext, type BrowserContext, type PlaywrightWorkerArgs, test as base } from "@playwright/test";

import { BLOG, PORT, SITE } from "./data";

/*
  The site answers at localhost (the portfolio), blog.localhost (the blog) and www.localhost (standing in
  for www). Chromium resolves *.localhost by itself, so pages can simply go there. Node cannot, so these
  request clients connect to 127.0.0.1 and name the address in the Host header, as a browser would, and
  the Worker routes on that header. They follow no redirects: a test that expects one reads its Location.
*/
type Hosts = { site: APIRequestContext; blog: APIRequestContext; www: APIRequestContext };

const at = (hostname: string) =>
  async ({ playwright }: PlaywrightWorkerArgs, use: (client: APIRequestContext) => Promise<void>) => {
    const client = await playwright.request.newContext({
      baseURL: `http://127.0.0.1:${PORT}`,
      extraHTTPHeaders: { host: `${hostname}:${PORT}` },
      maxRedirects: 0,
    });
    await use(client);
    await client.dispose();
  };

export const test = base.extend<Hosts>({
  site: at("localhost"),
  blog: at("blog.localhost"),
  www: at("www.localhost"),
});

export { expect } from "@playwright/test";

/**
 * The Cookie header this browser would send to the blog. The request clients above carry no cookies of
 * their own, so a request made "as the owner" or "with a copied cookie" passes this along.
 */
export async function blogCookies(context: BrowserContext): Promise<string> {
  return (await context.cookies(BLOG)).map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

/** Asks for a full address on the host it names, following no redirects. */
export function askFor({ site, blog }: Pick<Hosts, "site" | "blog">, address: string) {
  const url = new URL(address);
  const client = url.origin === SITE ? site : url.origin === BLOG ? blog : undefined;
  if (!client) throw new Error(`${address} is on neither the portfolio nor the blog`);
  return client.get(`${url.pathname}${url.search}`);
}

/** Where a redirect leads, as a full address. Workers give a redirect within the same host as a path. */
export const leadsTo = (from: string, location: string | undefined) => (location === undefined ? undefined : new URL(location, from).href);
