import { describe, expect, it } from "vitest";

import { getNotes, noteAsMarkdown, noteNumber, parseNote } from "./notes";

const valid = `---
no: 7
title: A title
summary: A summary.
date: 2026-11-24
---

Two words.
`;

describe("parseNote", () => {
  it("adds a reading time to the parsed file", () => {
    expect(parseNote("a-title", valid)).toMatchObject({ slug: "a-title", no: 7, body: "Two words.", minutes: 1 });
  });
});

describe("the notes in content/samples", () => {
  it("all parse, are numbered once each, and come newest first", async () => {
    const notes = await getNotes();
    expect(notes.length).toBeGreaterThan(0);
    const numbers = notes.map((n) => n.no);
    expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
    expect(new Set(numbers).size).toBe(numbers.length);
  });
});

describe("helpers", () => {
  it("pads the entry number", () => {
    expect(noteNumber(3)).toBe("003");
  });

  it("writes a note out as plain Markdown", () => {
    const text = noteAsMarkdown(parseNote("a-title", valid), "https://example.com/notes/a-title");
    expect(text.startsWith("# A title\n\nA summary.\n\n24 Nov 2026 · https://example.com/notes/a-title\n\nTwo words.")).toBe(true);
  });
});
