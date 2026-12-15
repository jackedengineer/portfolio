import type { NextConfig } from "next";

import { readOrigins } from "./src/lib/addresses";
import { securityHeaders } from "./src/server/security-headers";

// The two origins are fixed into the build, so a wrong one stops it here, with a message that says which.
readOrigins(process.env);

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders({ production: process.env.NODE_ENV === "production" }) }];
  },
  async rewrites() {
    // Every note has a plain Markdown twin at the same address plus ".md".
    return [{ source: "/notes/:file(.+\\.md)", destination: "/md/:file" }];
  },
};

export default nextConfig;
