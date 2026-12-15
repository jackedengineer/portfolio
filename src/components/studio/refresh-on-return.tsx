"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** The drawings this tab has shown. Kept as long as the tab keeps the site's script. */
const shown = new Set<string>();

/**
 * Reads the page's data again when the page is shown from a copy this tab has
 * shown before, as Back does.
 *
 * The framework draws a page anew on a visit, but Back shows it again from the
 * copy it was first drawn from. For a page that lists what other pages change,
 * that copy is out of date. Each drawing carries its own mark, `drawn`, so a
 * second showing of the same one can be told from a fresh visit.
 * https://nextjs.org/docs/app/glossary#client-cache
 */
export function RefreshOnReturn({ drawn }: { drawn: string }) {
  const router = useRouter();

  useEffect(() => {
    if (shown.has(drawn)) router.refresh();
    else shown.add(drawn);
  }, [drawn, router]);

  return null;
}
