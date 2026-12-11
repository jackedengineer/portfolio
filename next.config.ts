import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The two settings below are adopted together. https://nextjs.org/docs/app/guides/incremental-static-regeneration-cache-components
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
  async rewrites() {
    // Every note has a plain Markdown twin at the same address plus ".md".
    return [{ source: "/notes/:file(.+\\.md)", destination: "/md/:file" }];
  },
};

export default nextConfig;
