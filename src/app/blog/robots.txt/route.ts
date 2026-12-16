import { addresses } from "@/lib/addresses";

/*
  The blog's robots.txt, served at blog.jacked.dev/robots.txt by a rewrite in next.config.ts. Next.js makes
  robots.txt only at the root, where the portfolio's lives (src/app/robots.ts).
  The notes are open to every crawler, search and AI alike. The studio and the sign-in endpoints are not.
*/
export const dynamic = "force-static";

export function GET() {
  const text = ["User-agent: *", "Allow: /", "Disallow: /studio", "Disallow: /api/", "", `Sitemap: ${addresses.blog}/sitemap.xml`, ""];
  return new Response(text.join("\n"), { headers: { "content-type": "text/plain; charset=utf-8" } });
}
