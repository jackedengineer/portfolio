import type { NextConfig } from "next";

import { readOrigins } from "./src/lib/addresses";
import { securityHeaders } from "./src/server/security-headers";

// The two origins are fixed into the build, so a wrong one stops it here, with a message that says which.
const origins = readOrigins(process.env);

/*
  One Worker answers at two addresses (ADR-009). The host picks the route here, and no page reads the host,
  so a page is never stored twice and every redirect's target is fixed at build time.
  The tables these rules implement are in spec/SPEC-cloudflare-hosting.md, "Two addresses".
*/
const SITE = new URL(origins.site).hostname;
const BLOG = new URL(origins.blog).hostname;
/** A host condition. Next matches the host without its port, as a regular expression. */
const on = (hostname: string) => [{ type: "host" as const, value: hostname.replaceAll(".", "\\.") }];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders({ production: process.env.NODE_ENV === "production" }) }];
  },
  async redirects() {
    const WWW = `www.${SITE}`;
    /** A permanent redirect to `path` on the blog, from each of the given hosts. */
    const toBlog = (hosts: string[], source: string, path: string) =>
      hosts.map((host) => ({ source, has: on(host), destination: `${origins.blog}${path}`, permanent: true }));
    return [
      // The blog's addresses asked for under /notes, on any host. The Markdown rule comes before the
      // note rule, which would otherwise take "<address>.md" for an address.
      ...toBlog([SITE, WWW, BLOG], "/notes", "/"),
      ...toBlog([SITE, WWW, BLOG], "/notes/:file([^/]+\\.md)", "/:file"),
      ...toBlog([SITE, WWW, BLOG], "/notes/:slug", "/:slug"),
      ...toBlog([SITE, WWW, BLOG], "/md/:file([^/]+\\.md)", "/:file"),
      // Where the blog's robots.txt and sitemap are built; the blog answers them at its top (rewrites below).
      ...toBlog([SITE, WWW, BLOG], "/blog/:file(robots\\.txt|sitemap\\.xml)", "/:file"),
      // The feed, the studio, its sign-in and its cookies live on the blog alone (ADR-004). A 308 keeps the
      // method; a sign-in posted from here reaches the blog as same-site, which its sign-in gate refuses.
      ...toBlog([SITE, WWW], "/feed.xml", "/feed.xml"),
      ...toBlog([SITE, WWW], "/studio/:path*", "/studio/:path*"),
      ...toBlog([SITE, WWW], "/api/auth/:path*", "/api/auth/:path*"),
      // Last, so the rules above take www straight to the blog in one step.
      { source: "/:path*", has: on(WWW), destination: `${origins.site}/:path*`, permanent: true },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/", has: on(BLOG), destination: "/notes" },
        { source: "/robots.txt", has: on(BLOG), destination: "/blog/robots.txt" },
        { source: "/sitemap.xml", has: on(BLOG), destination: "/blog/sitemap.xml" },
        // Every note has a plain Markdown twin at its address plus ".md".
        { source: "/:file([^/]+\\.md)", has: on(BLOG), destination: "/md/:file" },
      ],
      // After the routes, so /studio, /feed.xml and the rest keep theirs; whatever is left is a note's address.
      afterFiles: [{ source: "/:slug", has: on(BLOG), destination: "/notes/:slug" }],
      fallback: [],
    };
  },
};

export default nextConfig;
