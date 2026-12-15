import { type APIRequestContext, type PlaywrightWorkerArgs, test as base } from "@playwright/test";

import { PORT } from "./data";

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
