import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";

/*
  The editor's own commands. Each takes the editor's state and returns the
  change to make, so the tests can run them without a browser.
  https://codemirror.net/docs/ref/#state.EditorState.changeByRange
*/

/**
 * Put a mark such as "**" either side of each selection, or take it away if
 * it is already there. With nothing selected the cursor ends up between the
 * marks.
 */
export function wrapSelection(state: EditorState, mark: string): TransactionSpec {
  const size = mark.length;
  return state.changeByRange((range) => {
    const { from, to } = range;
    const selected = state.sliceDoc(from, to);

    // The marks are inside the selection: "|**word**|".
    if (selected.length >= size * 2 && selected.startsWith(mark) && selected.endsWith(mark)) {
      return {
        changes: { from, to, insert: selected.slice(size, -size) },
        range: EditorSelection.range(from, to - size * 2),
      };
    }
    // The marks are just outside it: "**|word|**".
    if (state.sliceDoc(from - size, from) === mark && state.sliceDoc(to, to + size) === mark) {
      return {
        changes: [
          { from: from - size, to: from },
          { from: to, to: to + size },
        ],
        range: EditorSelection.range(from - size, to - size),
      };
    }
    return {
      changes: [
        { from, insert: mark },
        { from: to, insert: mark },
      ],
      range: EditorSelection.range(from + size, to + size),
    };
  });
}

const ADDRESS = /^https?:\/\/\S+$/;

/** Make the selection a Markdown link, and select the part that still has to be typed. */
export function linkSelection(state: EditorState): TransactionSpec {
  return state.changeByRange((range) => {
    const { from, to } = range;
    const selected = state.sliceDoc(from, to);
    const isAddress = ADDRESS.test(selected);
    const words = selected === "" || isAddress ? "text" : selected;
    const address = isAddress ? selected : "url";
    const insert = `[${words}](${address})`;
    const pick = words === selected ? { start: words.length + 3, length: address.length } : { start: 1, length: words.length };
    return {
      changes: { from, to, insert },
      range: EditorSelection.range(from + pick.start, from + pick.start + pick.length),
    };
  });
}

const BLOCKS = {
  tldr: { open: ":::tldr", close: ":::", placeholder: "The point of this note, in two or three sentences." },
  aside: { open: ":::aside", close: ":::", placeholder: "A note in the margin." },
  code: { open: "```ts", close: "```", placeholder: "code" },
};

export type BlockKind = keyof typeof BLOCKS;

/** How many line breaks to add so that `text` ends, or starts, with an empty line. None at an end of the note. */
function breaksNeeded(text: string, edge: "end" | "start"): string {
  if (text === "") return "";
  const have = edge === "end" ? /\n*$/.exec(text) : /^\n*/.exec(text);
  return "\n".repeat(Math.max(0, 2 - (have?.[0].length ?? 0)));
}

/**
 * Write one of the blocks a note can hold, on lines of its own. Selected text
 * becomes the block's content. Otherwise a placeholder does, selected so that
 * typing replaces it.
 */
export function insertBlock(state: EditorState, kind: BlockKind): TransactionSpec {
  const { open, close, placeholder } = BLOCKS[kind];
  const { from, to } = state.selection.main;
  const content = state.sliceDoc(from, to) || placeholder;
  const before = breaksNeeded(state.sliceDoc(0, from), "end");
  const rest = state.sliceDoc(to);
  const afterBlock = rest === "" ? "\n" : breaksNeeded(rest, "start");
  const start = from + before.length + open.length + 1;
  return {
    changes: { from, to, insert: `${before}${open}\n${content}\n${close}${afterBlock}` },
    selection: EditorSelection.range(start, start + content.length),
    scrollIntoView: true,
  };
}
