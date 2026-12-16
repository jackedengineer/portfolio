import type { ReactElement, ReactNode } from "react";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";

import { CodeBlock } from "@/components/code-block";

import type { Drawing, TocEntry } from "./markdown-shared";

/*
  An HTML tree in, React elements out: the half of the renderer the site
  carries. The tree is drawn from Markdown by src/lib/markdown-tree.ts, in the
  drawing Worker, and comes here as plain data, cached or fresh.
*/

/** The Markdown parser percent-encodes link addresses. Undo that before judging the scheme. */
function decodeHref(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

function Tldr({ children }: { children?: ReactNode }) {
  return (
    <div className="note-tldr" id="tldr">
      <span className="text-[17px] font-black">TL;DR</span>
      {children}
    </div>
  );
}

function Callout({ children }: { children?: ReactNode }) {
  return <div className="note-callout">{children}</div>;
}

function Aside({ children }: { children?: ReactNode }) {
  return (
    <aside className="note-aside" aria-label="Margin note">
      {children}
    </aside>
  );
}

/** True for a link with a scheme other than http, https or mailto, such as "javascript:". */
function hasUnsafeScheme(href: string): boolean {
  // Browsers skip leading spaces and control characters when they read a URL, so skip them here too.
  const scheme = /^[a-z][a-z0-9+.-]*:/i
    .exec(href.replace(/^[\u0000-\u0020]+/, ""))?.[0]
    .toLowerCase();
  return (
    scheme !== undefined && !["http:", "https:", "mailto:"].includes(scheme)
  );
}

function Anchor({ href, children }: { href?: string; children?: ReactNode }) {
  // An unsafe link keeps its words and loses its address.
  if (href === undefined || hasUnsafeScheme(decodeHref(href)))
    return <>{children}</>;
  const external = /^https?:\/\//.test(href);
  return (
    <a
      href={href}
      {...(external ? { rel: "noopener noreferrer", target: "_blank" } : {})}
    >
      {children}
    </a>
  );
}

const components = {
  "note-tldr": Tldr,
  "note-callout": Callout,
  "note-aside": Aside,
  "code-block": CodeBlock,
  a: Anchor,
};

export type Rendered = { content: ReactElement; toc: TocEntry[] };

/** Turn a drawn note into the page's elements. */
export function pageOf({ tree, toc }: Drawing): Rendered {
  const content = toJsxRuntime(tree, {
    Fragment,
    jsx,
    jsxs,
    components: components as never,
  });
  return { content, toc };
}
