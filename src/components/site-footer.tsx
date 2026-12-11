import { cacheLife } from "next/cache";

import { site } from "@content/site";

/*
  Prebuilt pages may not read the clock while they render, so the year is read
  in a cached function and refreshed daily.
  https://nextjs.org/docs/messages/blocking-prerender-current-time
*/
async function currentYear(): Promise<number> {
  "use cache";
  cacheLife("days");
  return new Date().getFullYear();
}

export async function SiteFooter({ note }: { note: string }) {
  return (
    <footer className="label flex flex-wrap justify-between gap-x-6 gap-y-1 border-t-[length:var(--rule-heavy)] border-ink pt-4 pb-5.5">
      <span>
        © {await currentYear()} {site.name}
      </span>
      <span>{note}</span>
    </footer>
  );
}
