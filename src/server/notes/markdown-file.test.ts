import { describe, expect, it } from "vitest";

import { parseNoteFile } from "./markdown-file";

const valid = `---
no: 7
title: A title
summary: A summary.
date: 2026-11-24
---

Two words.
`;

describe("parseNoteFile", () => {
  it("reads the frontmatter and the body", () => {
    const file = parseNoteFile("a-title", valid);
    expect(file).toMatchObject({ slug: "a-title", no: 7, title: "A title", summary: "A summary.", body: "Two words." });
    expect(file.date.toISOString()).toBe("2026-11-24T00:00:00.000Z");
  });

  it("names the file when the frontmatter is missing", () => {
    expect(() => parseNoteFile("oops", "Just text.")).toThrow("oops.md has no frontmatter block");
  });

  it("names the file and the field when a value is wrong", () => {
    expect(() => parseNoteFile("oops", valid.replace("no: 7", "no: seven"))).toThrow(/oops\.md[\s\S]*no/);
  });

  it("refuses a frontmatter key it does not know, so a mistyped or retired one is not silently ignored", () => {
    expect(() => parseNoteFile("oops", valid.replace("no: 7", "no: 7\ndraft: true"))).toThrow(/oops\.md[\s\S]*draft/);
  });

  it("refuses a file name the site uses for its own pages", () => {
    expect(() => parseNoteFile("studio", valid)).toThrow("studio.md: the site uses that address for its own pages");
  });

  it("refuses a file name that is not lowercase words joined by hyphens", () => {
    expect(() => parseNoteFile("Not A Slug", valid)).toThrow("lowercase words joined by hyphens");
  });
});
