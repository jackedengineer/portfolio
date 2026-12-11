import { describe, expect, it } from "vitest";

import { formatDate, noteAsMarkdown, noteNumber } from "./note-format";

describe("note formatting", () => {
  it("pads the entry number", () => {
    expect(noteNumber(3)).toBe("003");
    expect(noteNumber(1234)).toBe("1234");
  });

  it("prints a date the same way in every time zone", () => {
    expect(formatDate(new Date("2026-11-24T23:30:00Z"))).toBe("24 Nov 2026");
  });

  it("writes a note out as plain Markdown", () => {
    const note = { title: "A title", summary: "A summary.", publishedAt: new Date("2026-11-24T00:00:00Z"), body: "Two words." };
    expect(noteAsMarkdown(note, "https://example.com/notes/a-title")).toBe(
      "# A title\n\nA summary.\n\n24 Nov 2026 · https://example.com/notes/a-title\n\nTwo words.\n",
    );
  });
});
