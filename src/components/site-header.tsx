import Link from "next/link";

import { addresses } from "@/lib/addresses";
import { site } from "@content/site";

type Props = {
  /** What is written in the "Sheet" blank, for example "01, home". */
  sheet: string;
  current?: "work" | "notes" | "about";
  /** True when the page is inside the current tab's section but is not the page the tab opens, such as a note. */
  within?: boolean;
};

const tabs = [
  { key: "work", label: "Work", href: `${addresses.home}#work` },
  { key: "notes", label: "Notes", href: addresses.notes },
  { key: "about", label: "About", href: `${addresses.home}#about` },
] as const;

/**
 * The cover strip of the logbook: who it belongs to, which sheet this is, and the divider tabs. It is on
 * both addresses, so every link names its origin: "/" on the blog is the notes list, not the home page.
 */
export function SiteHeader({ sheet, current, within = false }: Props) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3.5 border-b-[length:var(--rule-heavy)] border-ink pt-6.5">
      <div className="flex flex-wrap items-end gap-x-9 gap-y-2.5 pb-3">
        <Link href={addresses.home} className="flex min-h-11 items-baseline gap-2.5">
          <span className="label">Athlete</span>
          <span className="blank text-[38px]">{site.name}</span>
        </Link>
        <p className="flex items-baseline gap-2.5">
          <span className="label">Sheet</span>
          <span className="blank text-[32px]">{sheet}</span>
        </p>
      </div>
      <nav aria-label="Primary" className="flex flex-wrap items-end gap-1 sm:gap-1.5">
        {tabs.map((tab) => (
          <Link key={tab.key} href={tab.href} className="tab" aria-current={current === tab.key ? (within ? "true" : "page") : undefined}>
            {tab.label}
          </Link>
        ))}
        <Link href={`${addresses.home}#contact`} className="tab tab-solid">
          Get in touch
        </Link>
      </nav>
    </header>
  );
}
