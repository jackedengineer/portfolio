import { createContext, Script } from "node:vm";

import type { Element, Root as HastRoot, RootContent } from "hast";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { toString as hastToString } from "hast-util-to-string";
import type { Root as MdastRoot } from "mdast";
import type {} from "mdast-util-directive";
import type { ReactElement, ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import rehypeSlug from "rehype-slug";
import remarkDirective from "remark-directive";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { createCssVariablesTheme, createHighlighter, type Highlighter } from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";
import { VFile } from "vfile";

import { CodeBlock } from "@/components/code-block";

/*
  Markdown in, React elements out. Nothing in a note is ever evaluated:
  raw HTML is dropped, and the only non-standard blocks are the ones named
  in BLOCKS below. An unknown ":::name" is printed as the text it was.
*/

/** The extra blocks a note may use, and the element each one becomes. */
const BLOCKS: Record<string, string> = {
  tldr: "note-tldr",
  callout: "note-callout",
  aside: "note-aside",
};

const LANGS = ["ts", "tsx", "js", "jsx", "json", "sql", "bash", "css", "html", "md", "yaml", "python", "go", "rust", "diff"];

const codeTheme = createCssVariablesTheme({
  name: "logbook",
  variablePrefix: "--code-",
  variableDefaults: {},
  fontStyle: true,
});

/*
  The highlighter runs its grammars as JavaScript and not as WebAssembly,
  because only JavaScript can be stopped half-way and leave nothing broken
  behind. A code block of hostile text keeps either engine busy for a minute.
*/
let highlighter: Promise<Highlighter> | undefined;
function getHighlighter(): Promise<Highlighter> {
  highlighter ??= createHighlighter({ themes: [codeTheme], langs: LANGS, engine: createJavaScriptRegexEngine() });
  return highlighter;
}

/** How long one text may take to render, in milliseconds. A long note takes a tenth of this. */
export const RENDER_BUDGET_MS = 4_000;

/** How many elements deep a rendered note may go. Real writing stays under twenty. */
export const MAX_DEPTH = 100;

/** Thrown for a text the renderer gives up on: it would take too long, or it is nested too deep to draw. */
export class RenderRefused extends Error {
  override readonly name = "RenderRefused";

  constructor(readonly reason: "too-slow" | "too-deep") {
    super(`The text was not rendered: ${reason}.`);
  }
}

const sandbox = createContext({});
const callWork = new Script("work()");

/**
 * Run work that must not hold the server. Markdown that costs the parser the
 * square of its length is easy to write by accident, so the work is given a
 * time limit, and Node stops it at the limit wherever it has got to.
 */
function withinBudget<T>(ms: number, work: () => T): T {
  sandbox.work = work;
  try {
    return callWork.runInContext(sandbox, { timeout: ms }) as T;
  } catch (error) {
    if ((error as { code?: unknown }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      // The highlighter may have been stopped part-way through a grammar. The next render builds a new one.
      highlighter = undefined;
      throw new RenderRefused("too-slow");
    }
    // Nesting can also run the parser out of stack before the depth is ever counted.
    if (error instanceof RangeError) throw new RenderRefused("too-deep");
    throw error;
  } finally {
    sandbox.work = undefined;
  }
}

function depthOf(tree: HastRoot): number {
  let depth = 0;
  for (let level: Array<HastRoot | RootContent> = [tree]; level.length > 0; depth += 1) {
    level = level.flatMap((node) => ("children" in node ? node.children : []));
  }
  return depth;
}

function remarkNoteBlocks() {
  return (tree: MdastRoot, file: VFile) => {
    visit(tree, (node, index, parent) => {
      if (node.type !== "containerDirective" && node.type !== "leafDirective" && node.type !== "textDirective") {
        return;
      }
      if (node.type === "containerDirective" && Object.hasOwn(BLOCKS, node.name)) {
        node.data = { hName: BLOCKS[node.name] };
        return;
      }
      /* Not one of ours: put the source text back, so "key:value" in prose survives. */
      if (!parent || index === undefined || !node.position) return;
      const source = String(file.value).slice(node.position.start.offset, node.position.end.offset);
      parent.children[index] =
        node.type === "textDirective"
          ? { type: "text", value: source }
          : { type: "paragraph", children: [{ type: "text", value: source }] };
      return [SKIP, index + 1];
    });
  };
}

function rehypeCodeBlocks(shiki: Highlighter) {
  return (tree: HastRoot) => {
    visit(tree, "element", (node, index, parent) => {
      if (node.tagName !== "pre" || !parent || index === undefined) return;
      const code = node.children.find((c): c is Element => c.type === "element" && c.tagName === "code");
      if (!code) return;
      const classes = Array.isArray(code.properties.className) ? code.properties.className.map(String) : [];
      const asked = classes.find((c) => c.startsWith("language-"))?.slice("language-".length) ?? "text";
      const lang = shiki.getLoadedLanguages().includes(asked) ? asked : "text";
      const raw = hastToString(code).replace(/\n$/, "");
      const meta = (code.data as { meta?: string } | undefined)?.meta ?? "";
      const title = /title="([^"]+)"/.exec(meta)?.[1];
      const pre = shiki.codeToHast(raw, { lang, theme: "logbook" }).children[0];
      parent.children[index] = {
        type: "element",
        tagName: "code-block",
        properties: { title, raw },
        children: pre ? [pre as Element] : [],
      };
      return [SKIP, index + 1];
    });
  };
}

export type TocEntry = { id: string; text: string };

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
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(href.replace(/^[\u0000-\u0020]+/, ""))?.[0].toLowerCase();
  return scheme !== undefined && !["http:", "https:", "mailto:"].includes(scheme);
}

function Anchor({ href, children }: { href?: string; children?: ReactNode }) {
  // An unsafe link keeps its words and loses its address.
  if (href === undefined || hasUnsafeScheme(decodeHref(href))) return <>{children}</>;
  const external = /^https?:\/\//.test(href);
  return (
    <a href={href} {...(external ? { rel: "noopener noreferrer", target: "_blank" } : {})}>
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

function render(source: string, shiki: Highlighter): Rendered {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDirective)
    .use(remarkNoteBlocks)
    .use(remarkRehype)
    .use(rehypeSlug)
    .use(rehypeCodeBlocks, shiki);

  const file = new VFile(source);
  const tree = processor.runSync(processor.parse(file), file);
  if (depthOf(tree) > MAX_DEPTH) throw new RenderRefused("too-deep");

  const toc: TocEntry[] = [];
  visit(tree, "element", (node) => {
    if (node.tagName === "h2" && typeof node.properties.id === "string") {
      toc.push({ id: node.properties.id, text: hastToString(node) });
    }
  });

  const content = toJsxRuntime(tree, {
    Fragment,
    jsx,
    jsxs,
    components: components as never,
  });
  return { content, toc };
}

/**
 * Turn a note's Markdown into React elements and a list of its sections.
 * Throws RenderRefused for a text that takes longer than the limit or is nested too deep.
 */
export async function renderMarkdown(source: string, { withinMs = RENDER_BUDGET_MS } = {}): Promise<Rendered> {
  const shiki = await getHighlighter();
  return withinBudget(withinMs, () => render(source, shiki));
}
