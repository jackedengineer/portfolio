import type { MetadataRoute } from "next";

import { addresses } from "@/lib/addresses";

/* The portfolio's sitemap: its one page. The notes are in the blog's (src/app/blog/sitemap.ts). */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: addresses.home }];
}
