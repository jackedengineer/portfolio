import type { Metadata } from "next";
import type { ReactNode } from "react";

/* Everything under /studio is private. Nothing here is for search engines or for the cache. */
export const metadata: Metadata = {
  title: { default: "Studio", template: "%s · Studio" },
  robots: { index: false, follow: false },
};

export default function StudioRootLayout({ children }: { children: ReactNode }) {
  return children;
}
