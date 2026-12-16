import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { pageOf } from "./markdown";
import { drawInProcess } from "./markdown-inline";
import { MAX_DEPTH } from "./markdown-shared";
import { drawTree } from "./markdown-tree";

/** Draw a text and turn it into the page, through JSON as the cache and the drawing Worker's answer do. */
async function rendered(markdown: string) {
  const answer = await drawInProcess(markdown);
  if (answer.status !== "drawn") throw new Error(`not drawn: ${answer.status}`);
  return pageOf(JSON.parse(JSON.stringify(answer.drawing)));
}

async function html(markdown: string): Promise<string> {
  return renderToStaticMarkup((await rendered(markdown)).content);
}

describe("drawing a note", () => {
  it("renders the TL;DR block", async () => {
    const out = await html(":::tldr\nOne row, three states.\n:::");
    expect(out).toContain('class="note-tldr"');
    expect(out).toContain("One row, three states.");
  });

  it("renders a margin note as an aside", async () => {
    const out = await html("A paragraph.\n\n:::aside\nhistory is never rewritten\n:::");
    expect(out).toContain('<aside class="note-aside"');
    expect(out).toContain("history is never rewritten");
  });

  it("prints an unknown block as the text it was", async () => {
    const out = await html(":::danger\nboom\n:::");
    expect(out).not.toContain("<danger");
    expect(out).toContain(":::danger");
    expect(out).toContain("boom");
  });

  it("keeps prose that only looks like a directive", async () => {
    expect(await html("Store it as key:value pairs.")).toContain("key:value pairs.");
  });

  it("drops raw HTML instead of running it", async () => {
    const out = await html('Hello <script>alert(1)</script> <b onclick="steal()">there</b>');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("onclick");
  });

  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x"])(
    "prints the text of a link to %j without the link",
    async (href) => {
      const out = await html(`[click me](<${href}>)`);
      expect(out).toContain("click me");
      expect(out).not.toContain("<a");
      expect(out.toLowerCase()).not.toContain("script:");
    },
  );

  it.each([
    ["https://example.com/page", 'href="https://example.com/page"'],
    ["mailto:someone@example.com", 'href="mailto:someone@example.com"'],
    ["/notes/another", 'href="/notes/another"'],
    ["#a-section", 'href="#a-section"'],
    ["another-note", 'href="another-note"'],
  ])("keeps a link to %j", async (href, expected) => {
    expect(await html(`[a link](${href})`)).toContain(expected);
  });

  it("gives a code sample its file name, a copy button and highlighting", async () => {
    const out = await html('```ts title="src/schema.ts"\nexport const a = "b"; // note\n```');
    expect(out).toContain("src/schema.ts");
    expect(out).toContain("Copy");
    expect(out).toContain("--code-token-string");
    expect(out.match(/<pre/g)).toHaveLength(1);
  });

  it("falls back to plain text for a language it does not know", async () => {
    const out = await html("```brainfuck\n+++.\n```");
    expect(out).toContain("+++.");
  });

  it("lists second-level headings for the table of contents", async () => {
    const { toc } = await rendered("## What a request stores\n\nText.\n\n### Detail\n\n## Merging creates the match");
    expect(toc).toEqual([
      { id: "what-a-request-stores", text: "What a request stores" },
      { id: "merging-creates-the-match", text: "Merging creates the match" },
    ]);
  });
});

describe("the limits on drawing", () => {
  it("gives up on text the parser cannot finish in time", async () => {
    // Emphasis nested this deep costs the parser the square of its length: minutes, left alone.
    const slow = `${"*a ".repeat(20_000)}b${" a*".repeat(20_000)}`;
    const start = performance.now();
    expect(await drawInProcess(slow, 200)).toEqual({ status: "too-slow" });
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("gives up on a code block the highlighter cannot finish in time", async () => {
    const slow = `\`\`\`md\n${"*a ".repeat(16_000)}\n\`\`\``;
    const start = performance.now();
    expect(await drawInProcess(slow, 300)).toEqual({ status: "too-slow" });
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("renders as before once it has given up", async () => {
    const note = "Some *words*.\n\n```ts\nconst a: number = 1;\n```";
    const before = await html(note);
    expect(await drawInProcess("*a ".repeat(60_000), 50)).toEqual({ status: "too-slow" });
    expect(await drawInProcess(`\`\`\`md\n${"*a ".repeat(16_000)}\n\`\`\``, 50)).toEqual({ status: "too-slow" });
    expect(await html(note)).toBe(before);
  });

  it("refuses text nested deeper than a page can be", async () => {
    expect(await drawInProcess(`${">".repeat(MAX_DEPTH)} a`)).toEqual({ status: "too-deep" });
    // Deep enough to run the parser out of stack, which is the same answer.
    expect(await drawInProcess(`${">".repeat(4_000)} a`)).toEqual({ status: "too-deep" });
  });

  it("answers the same way where the drawing Worker runs it, with no time limit of its own", async () => {
    expect(await drawTree(`${">".repeat(MAX_DEPTH)} a`)).toEqual({ status: "too-deep" });
    expect(await drawTree(`${">".repeat(4_000)} a`)).toEqual({ status: "too-deep" });
    const answer = await drawTree("Some *words*.");
    expect(answer.status).toBe("drawn");
  });

  it("leaves where each part came from out of the tree, which nothing reads", async () => {
    const answer = await drawInProcess("## A heading\n\nSome *words*.");
    if (answer.status !== "drawn") throw new Error(answer.status);
    expect(JSON.stringify(answer.drawing.tree)).not.toContain('"position"');
  });

  it("renders the nesting real writing uses", async () => {
    const list = Array.from({ length: 12 }, (_, level) => `${"  ".repeat(level)}- level ${level}`).join("\n");
    const out = await html(`> ${">".repeat(5)} a quote in quotes\n\n${list}\n\n> - **[bold link](https://example.com)**`);
    expect(out).toContain("level 11");
    expect(out).toContain("a quote in quotes");
  });

  it("renders a long note well inside the limit", async () => {
    const section = "## A heading\n\nSome *words* and a [link](https://example.com), then `code`.\n\n```ts\nconst a = 1;\n```\n\n";
    const start = performance.now();
    expect((await drawInProcess(section.repeat(600))).status).toBe("drawn");
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

