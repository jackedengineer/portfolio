"use client";

import { defaultKeymap, history, historyField, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useId, useRef, useState } from "react";

import { type BlockKind, insertBlock, linkSelection, wrapSelection } from "./editor-commands";

type Command = (state: EditorState) => TransactionSpec;

const bold: Command = (state) => wrapSelection(state, "**");
const italic: Command = (state) => wrapSelection(state, "_");
const block =
  (kind: BlockKind): Command =>
  (state) =>
    insertBlock(state, kind);

function run(view: EditorView, command: Command): boolean {
  view.dispatch(view.state.update(command(view.state), { userEvent: "input" }));
  return true;
}

/*
  Tab is deliberately not bound, so it moves to the next control and the
  keyboard can always leave the editor. Lines are indented with Ctrl+] and
  Ctrl+[, which are in the default keymap.
  https://codemirror.net/examples/tab/
*/
const keys = keymap.of([
  { key: "Mod-b", run: (view) => run(view, bold) },
  { key: "Mod-i", run: (view) => run(view, italic) },
  { key: "Mod-k", run: (view) => run(view, linkSelection) },
  ...historyKeymap,
  ...defaultKeymap,
]);

// Colours come from the site's tokens, so a redesign of theme.css reaches the editor too.
const marks = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "800" },
  { tag: tags.strong, fontWeight: "800" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: [tags.link, tags.url], color: "var(--color-pen-deep)" },
  { tag: [tags.processingInstruction, tags.meta, tags.quote], color: "var(--color-dim)" },
]);

/*
  The editor dressed like the other fields. This has to be a CodeMirror theme
  and not rules in globals.css: the site's styles sit in a cascade layer, and
  CodeMirror's own, which are outside any layer, would win every conflict.
  https://codemirror.net/examples/styling/
*/
const look = EditorView.theme({
  "&": {
    minHeight: "60vh",
    border: "2px solid var(--color-ink)",
    borderRadius: "6px",
    background: "#fff",
    fontSize: "16px",
  },
  "&.cm-focused": { outline: "2.5px solid var(--color-ink)", outlineOffset: "3px" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-content": { padding: "12px 0", caretColor: "var(--color-ink)" },
  ".cm-line": { padding: "0 14px" },
  ".cm-placeholder": { color: "var(--color-dim)" },
});

const TOOLS: Array<{ label: string; hint?: string; command: Command }> = [
  { label: "Bold", hint: "B", command: bold },
  { label: "Italic", hint: "I", command: italic },
  { label: "Link", hint: "K", command: linkSelection },
  { label: "TL;DR", command: block("tldr") },
  { label: "Margin note", command: block("aside") },
  { label: "Code", command: block("code") },
];

type Props = {
  /** The text when the editor opens. After that the editor holds the text and reports each change. */
  initialText: string;
  /** The id of the visible label, which names the editor for a screen reader. */
  labelledBy: string;
  /** True while the text cannot be saved as it stands. */
  invalid: boolean;
  /** The id of the sentence that says why, which is on the page only while `invalid` is true. */
  problemId: string;
  onChange: (text: string) => void;
  /**
   * Where the editor leaves its text, caret and undo history when it is taken
   * down, and finds them when it is put up again: the note's desk, which
   * outlives the page.
   */
  memory: { keptEditor: () => unknown; keepEditor: (json: unknown) => void };
};

/** What the editor keeps besides the text: the undo history. */
const KEPT_FIELDS = { history: historyField };

/** The kept editor, if it holds the text the editor is opened with. Anything else is not the same note's editor. */
function keptFor(json: unknown, text: string): unknown {
  return typeof json === "object" && json !== null && "doc" in json && json.doc === text ? json : null;
}

/** Where the bar at the top of the window ends. The caret is kept below it. */
const underTheBar = () => ({ top: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0 });

/**
 * The Markdown editor. It is only ever loaded inside the studio, and only in
 * a browser, which is why it may ask what kind of keyboard it is talking to.
 */
export function MarkdownEditor({ initialText, labelledBy, invalid, problemId, onChange, memory }: Props) {
  const keysId = useId();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const opened = useRef({ initialText, onChange, memory });
  /** The part of the editor's setup that changes after it is made: whether the text is marked as wrong. */
  const [validity] = useState(() => new Compartment());
  // The keys are bound as "Mod": Command on Apple keyboards and Control on the rest.
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? "Cmd" : "Ctrl";
  useEffect(() => {
    opened.current.onChange = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!host.current) return;
    const extensions = [
      history(),
      keys,
      markdown(),
      syntaxHighlighting(marks),
      look,
      EditorView.lineWrapping,
      // The window scrolls, not the editor, and the editor would otherwise take the window's very top as free.
      EditorView.scrollMargins.of(underTheBar),
      placeholder("Write the note in Markdown."),
      EditorView.contentAttributes.of({
        "aria-labelledby": labelledBy,
        "aria-multiline": "true",
        spellcheck: "true",
        autocapitalize: "sentences",
      }),
      validity.of(EditorView.contentAttributes.of({ "aria-describedby": keysId })),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) opened.current.onChange(update.state.doc.toString());
      }),
    ];
    const { initialText: text, memory: desk } = opened.current;
    const kept = keptFor(desk.keptEditor(), text);
    const created = new EditorView({
      parent: host.current,
      // Put back as it was left, undo history and all, when the note's desk kept it. Otherwise opened afresh.
      state: kept ? EditorState.fromJSON(kept, { extensions }, KEPT_FIELDS) : EditorState.create({ doc: text, extensions }),
    });
    view.current = created;
    // A click on a label focuses a form field by itself, but not an editor like this one.
    const label = document.getElementById(labelledBy);
    const focus = () => created.focus();
    label?.addEventListener("click", focus);
    return () => {
      label?.removeEventListener("click", focus);
      desk.keepEditor(created.state.toJSON(KEPT_FIELDS));
      created.destroy();
      view.current = null;
    };
  }, [labelledBy, keysId, validity]);

  useEffect(() => {
    view.current?.dispatch({
      effects: validity.reconfigure(
        EditorView.contentAttributes.of(
          invalid ? { "aria-invalid": "true", "aria-describedby": `${problemId} ${keysId}` } : { "aria-describedby": keysId },
        ),
      ),
    });
  }, [invalid, problemId, keysId, validity]);

  function use(command: Command) {
    if (!view.current) return;
    run(view.current, command);
    view.current.focus();
  }

  return (
    <div className="flex flex-col gap-2">
      {/* A group and not a toolbar: a toolbar promises arrow keys between its buttons, and each of these is a Tab stop. */}
      <div role="group" aria-label="Formatting" className="flex flex-wrap gap-2">
        {TOOLS.map(({ label, hint, command }) => (
          <button
            key={label}
            type="button"
            className="tool"
            // Keeps the selection in the text while the button is pressed with a mouse or finger.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => use(command)}
            aria-keyshortcuts={hint ? `${mac ? "Meta" : "Control"}+${hint}` : undefined}
          >
            {label}
          </button>
        ))}
      </div>
      <div ref={host} />
      <p id={keysId} className="hint">
        Tab moves to the next control; it does not indent. To indent a line press {mod}+], and {mod}+[ to take it back.
        Bold is {mod}+B, italic {mod}+I, link {mod}+K, and {mod}+S saves now.
      </p>
    </div>
  );
}
