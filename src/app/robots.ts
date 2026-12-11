import type { MetadataRoute } from "next";

import { site } from "@content/site";

/* The public site is open to every crawler, search and AI alike. The studio and the sign-in endpoints are not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/studio", "/api/"] }],
    sitemap: `${site.url}/sitemap.xml`,
  };
}
