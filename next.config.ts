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
    const toBlog = (source: string, path: string) => [
      { source, has: on(SITE), destination: `${origins.blog}${path}`, permanent: true },
      { source, has: on(BLOG), destination: `${origins.blog}${path}`, permanent: true },
    ];
    return [
      { source: "/:path*", has: on(`www.${SITE}`), destination: `${origins.site}/:path*`, permanent: true },
      // The blog's addresses asked for under /notes, on either host. The Markdown rule comes before the
      // note rule, which would otherwise take "<address>.md" for an address.
      ...toBlog("/notes", "/"),
      ...toBlog("/notes/:file([^/]+\\.md)", "/:file"),
      ...toBlog("/notes/:slug", "/:slug"),
      ...toBlog("/md/:file", "/:file"),
      { source: "/feed.xml", has: on(SITE), destination: `${origins.blog}/feed.xml`, permanent: true },
      // The studio, its sign-in and its cookies live on the blog alone (ADR-004). A 308 keeps the method, and
      // a sign-in posted here arrives at the blog from this origin, which the blog does not trust.
      { source: "/studio/:path*", has: on(SITE), destination: `${origins.blog}/studio/:path*`, permanent: true },
      { source: "/api/auth/:path*", has: on(SITE), destination: `${origins.blog}/api/auth/:path*`, permanent: true },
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
