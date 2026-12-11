"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Reads the page's data again whenever the page is shown again after being left.
 *
 * The framework hides a page that is left and shows the same page on the way
 * back, as it was. For a page that lists what other pages change, "as it was"
 * is out of date.
 * https://nextjs.org/docs/app/guides/preserving-ui-state#distinguishing-first-mount-from-re-show
 */
export function RefreshOnReturn() {
  const router = useRouter();
  const shownBefore = useRef(false);

  useEffect(() => {
    if (shownBefore.current) router.refresh();
    shownBefore.current = true;
  }, [router]);

  return null;
}
