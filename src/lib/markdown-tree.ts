import type { Element, Root as HastRoot, RootContent } from "hast";
import { toString as hastToString } from "hast-util-to-string";
import type { Root as MdastRoot } from "mdast";
import type {} from "mdast-util-directive";
import rehypeSlug from "rehype-slug";
import remarkDirective from "remark-directive";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { createCssVariablesTheme, createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";
import { VFile } from "vfile";

import { MAX_DEPTH, type TocEntry, type TreeAnswer } from "./markdown-shared";

/*
  Markdown in, an HTML tree out. Nothing in a note is ever evaluated: raw
  HTML is dropped, and the only non-standard blocks are the ones named in
  BLOCKS below. An unknown ":::name" is printed as the text it was.

  This half carries the Markdown libraries and the highlighter. It runs in the
  drawing Worker, and in process under Node (src/lib/markdown-inline.ts). The
  site turns the tree into a page with src/lib/markdown.tsx.
*/

/** The extra blocks a note may use, and the element each one becomes. */
const BLOCKS: Record<string, string> = {
  tldr: "note-tldr",
  callout: "note-callout",
  aside: "note-aside",
};

/*
  The languages a code sample may be highlighted in, loaded one by one so a
  bundle carries these and not every grammar the highlighter knows. HTML
  brings JavaScript and CSS with it.
*/
const LANGS = [
  import("shiki/langs/typescript.mjs"),
  import("shiki/langs/tsx.mjs"),
  import("shiki/langs/javascript.mjs"),
  import("shiki/langs/jsx.mjs"),
  import("shiki/langs/json.mjs"),
  import("shiki/langs/sql.mjs"),
  import("shiki/langs/bash.mjs"),
  import("shiki/langs/css.mjs"),
  import("shiki/langs/html.mjs"),
  import("shiki/langs/markdown.mjs"),
  import("shiki/langs/yaml.mjs"),
  import("shiki/langs/python.mjs"),
  import("shiki/langs/go.mjs"),
  import("shiki/langs/rust.mjs"),
  import("shiki/langs/diff.mjs"),
];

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
let highlighter: Promise<HighlighterCore> | undefined;

export function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= createHighlighterCore({ themes: [codeTheme], langs: LANGS, engine: createJavaScriptRegexEngine() });
  return highlighter;
}

/** The highlighter may have been stopped part-way through a grammar. The next drawing builds a new one. */
export function forgetHighlighter(): void {
  highlighter = undefined;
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

function rehypeCodeBlocks(shiki: HighlighterCore) {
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

/** Where each node came from in the source. Nothing downstream reads it, and it is most of the tree's size. */
function dropPositions(tree: HastRoot): HastRoot {
  visit(tree, (node) => {
    delete node.position;
  });
  return tree;
}

/**
 * Draw a text with a highlighter that is ready. Synchronous, so that the caller
 * under Node can put a time limit on all of it. Nesting can run the parser out
 * of stack before the depth is ever counted, which throws a RangeError.
 */
export function treeOf(source: string, shiki: HighlighterCore): TreeAnswer {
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
  if (depthOf(tree) > MAX_DEPTH) return { status: "too-deep" };

  const toc: TocEntry[] = [];
  visit(tree, "element", (node) => {
    if (node.tagName === "h2" && typeof node.properties.id === "string") {
      toc.push({ id: node.properties.id, text: hastToString(node) });
    }
  });
  return { status: "drawn", drawing: { tree: dropPositions(tree), toc } };
}

/** Draw a text, as the drawing Worker does. Its time is limited by the Worker's CPU limit and by the caller's clock. */
export async function drawTree(source: string): Promise<TreeAnswer> {
  const shiki = await getHighlighter();
  try {
    return treeOf(source, shiki);
  } catch (error) {
    if (error instanceof RangeError) return { status: "too-deep" };
    throw error;
  }
}
