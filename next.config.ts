import type { NextConfig } from "next";

import { securityHeaders } from "./src/server/security-headers";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The two settings below are adopted together. https://nextjs.org/docs/app/guides/incremental-static-regeneration-cache-components
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders({ production: process.env.NODE_ENV === "production" }) }];
  },
  async rewrites() {
    // Every note has a plain Markdown twin at the same address plus ".md".
    return [{ source: "/notes/:file(.+\\.md)", destination: "/md/:file" }];
  },
};

export default nextConfig;
