import type { MetadataRoute } from "next";

import { addresses } from "@/lib/addresses";

/*
  The portfolio's robots.txt, open to every crawler. The studio and sign-in live on the blog, which has its
  own (src/app/blog/robots.txt); they are listed here too in case a crawler follows the redirect.
*/
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/studio", "/api/"] }],
    sitemap: `${addresses.site}/sitemap.xml`,
  };
}
