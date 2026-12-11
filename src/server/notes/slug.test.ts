import { describe, expect, it } from "vitest";

import { slugify } from "./slug";

describe("slugify", () => {
  it.each([
    ["A like is a pull request", "a-like-is-a-pull-request"],
    ["Cite the page or don't answer", "cite-the-page-or-dont-answer"],
    ["Café déjà vu", "cafe-deja-vu"],
    ["  Spaces,   punctuation & symbols!  ", "spaces-punctuation-symbols"],
    ["Next.js 16 → faster?", "next-js-16-faster"],
    ["🚀", ""],
    ["", ""],
  ])("turns %j into %j", (title, slug) => {
    expect(slugify(title)).toBe(slug);
  });

  it("stops at a word boundary within 80 characters", () => {
    const slug = slugify("word ".repeat(40));
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug).toMatch(/^word(-word)*$/);
  });

  it("cuts a single word that is longer than 80 characters", () => {
    expect(slugify("x".repeat(200))).toBe("x".repeat(80));
  });
});
