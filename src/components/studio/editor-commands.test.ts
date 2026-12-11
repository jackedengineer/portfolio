import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { insertBlock, linkSelection, wrapSelection } from "./editor-commands";

/** A document written with "|" where the selection starts and ends. One "|" is a cursor. */
function at(marked: string): EditorState {
  const first = marked.indexOf("|");
  const second = marked.indexOf("|", first + 1);
  const doc = marked.replaceAll("|", "");
  const selection = second === -1 ? EditorSelection.cursor(first) : EditorSelection.range(first, second - 1);
  return EditorState.create({ doc, selection });
}

/** The document after a command, with the selection marked the same way. */
function after(state: EditorState, spec: TransactionSpec): string {
  const next = state.update(spec).state;
  const { from, to } = next.selection.main;
  const doc = next.doc.toString();
  return from === to
    ? `${doc.slice(0, from)}|${doc.slice(from)}`
    : `${doc.slice(0, from)}|${doc.slice(from, to)}|${doc.slice(to)}`;
}

describe("wrapSelection, behind bold and italic", () => {
  const bold = (marked: string) => after(at(marked), wrapSelection(at(marked), "**"));

  it("wraps the selected words and keeps them selected", () => {
    expect(bold("a |strong| word")).toBe("a **|strong|** word");
  });

  it("with nothing selected, leaves the cursor between the marks, ready to type", () => {
    expect(bold("a | word")).toBe("a **|** word");
  });

  it("unwraps when the selection is already wrapped", () => {
    expect(bold("a **|strong|** word")).toBe("a |strong| word");
  });

  it("unwraps when the selection includes the marks", () => {
    expect(bold("a |**strong**| word")).toBe("a |strong| word");
  });

  it("takes back an empty pair when asked twice", () => {
    expect(bold("a **|** word")).toBe("a | word");
  });

  it("uses whatever mark it is given", () => {
    const state = at("an |italic| word");
    expect(after(state, wrapSelection(state, "_"))).toBe("an _|italic|_ word");
  });
});

describe("linkSelection", () => {
  const link = (marked: string) => after(at(marked), linkSelection(at(marked)));

  it("turns the selected words into a link and selects the address to type over", () => {
    expect(link("read the |docs| first")).toBe("read the [docs](|url|) first");
  });

  it("with nothing selected, writes a link and selects its words", () => {
    expect(link("see |")).toBe("see [|text|](url)");
  });

  it("uses a selected address as the address and selects the words", () => {
    expect(link("see |https://example.com/a|")).toBe("see [|text|](https://example.com/a)");
  });
});

describe("insertBlock", () => {
  const insert = (marked: string, kind: Parameters<typeof insertBlock>[1]) =>
    after(at(marked), insertBlock(at(marked), kind));

  it("writes a TL;DR into an empty note and selects its words", () => {
    expect(insert("|", "tldr")).toBe(":::tldr\n|The point of this note, in two or three sentences.|\n:::\n");
  });

  it("puts a block on lines of its own, with an empty line either side", () => {
    expect(insert("Before.|After.", "aside")).toBe("Before.\n\n:::aside\n|A note in the margin.|\n:::\n\nAfter.");
  });

  it("does not add empty lines that are already there", () => {
    expect(insert("Before.\n\n|\n\nAfter.", "aside")).toBe(
      "Before.\n\n:::aside\n|A note in the margin.|\n:::\n\nAfter.",
    );
  });

  it("adds one line break where there is one already", () => {
    expect(insert("Before.\n|\nAfter.", "aside")).toBe("Before.\n\n:::aside\n|A note in the margin.|\n:::\n\nAfter.");
  });

  it("wraps the selected text instead of a placeholder", () => {
    expect(insert("|Already written.|", "tldr")).toBe(":::tldr\n|Already written.|\n:::\n");
  });

  it("writes a code sample with a language to change", () => {
    expect(insert("|", "code")).toBe("```ts\n|code|\n```\n");
  });

  it("wraps selected lines as code", () => {
    expect(insert("Intro.\n\n|const a = 1;\nconst b = 2;|", "code")).toBe(
      "Intro.\n\n```ts\n|const a = 1;\nconst b = 2;|\n```\n",
    );
  });
});
