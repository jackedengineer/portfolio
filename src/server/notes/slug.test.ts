import { readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { isReserved, slugify } from "./slug";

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

describe("isReserved", () => {
  // A note sits at the top of the blog, so a note named like a top-level route would be hidden by it.
  it("covers every top-level route a note's address could be", () => {
    const app = path.resolve(import.meta.dirname, "../../app");
    const routes = readdirSync(app, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !/^[(_[@]/.test(entry.name))
      .map((entry) => entry.name)
      // A route whose name could never be an address (feed.xml, llms.txt) cannot hide a note.
      .filter((name) => slugify(name) === name);
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) expect(isReserved(route), `src/app/${route}`).toBe(true);
  });

  it("leaves ordinary addresses alone", () => {
    expect(isReserved("a-like-is-a-pull-request")).toBe(false);
    expect(isReserved("studio-notes")).toBe(false);
  });
});
