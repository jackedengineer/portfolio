import Link from "next/link";
import type { ReactNode } from "react";

import { addresses } from "@/lib/addresses";
import { site } from "@content/site";

type Props = {
  title: string;
  /** Keep the heading for screen readers only, for a page whose first field already shows its name. */
  hideTitle?: boolean;
  actions?: ReactNode;
  children: ReactNode;
  narrow?: boolean;
};

/** The plain frame every studio page sits in: where you are, a way back to the site, and the page's own actions. */
export function StudioFrame({ title, hideTitle, actions, children, narrow }: Props) {
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 border-b-[length:var(--rule-heavy)] border-ink py-4">
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <Link href={addresses.home} className="font-black">
            {site.name}
          </Link>
          <span className="label label-lg">Studio</span>
        </p>
        {actions !== undefined && <div className="flex flex-wrap items-center gap-x-6 gap-y-1">{actions}</div>}
      </header>
      <main className={`flex flex-col gap-6 pt-[clamp(28px,4vw,56px)] pb-[clamp(48px,6vw,88px)] ${narrow ? "max-w-[34rem]" : ""}`}>
        <h1 className={hideTitle ? "sr-only" : "t-h2"}>{title}</h1>
        {children}
      </main>
    </>
  );
}
