import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
  /**
   * The names that answer at the top of an address: folders, including those inside route groups, and the
   * metadata images Next serves from a file of their own name (icon.tsx at /icon). Files in public/ answer on
   * both addresses before the Worker runs.
   */
  function topLevelNames(app: string, assets: string): string[] {
    const images = /^(?:icon|apple-icon|opengraph-image|twitter-image)\d*\.(?:tsx?|jsx?|png|jpe?g|gif|svg|ico)$/;
    const walk = (folder: string): string[] =>
      readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
        if (entry.isDirectory() && /^\(.+\)$/.test(entry.name)) return walk(path.join(folder, entry.name));
        if (entry.isDirectory()) return /^[_[@]/.test(entry.name) ? [] : [entry.name];
        return images.test(entry.name) ? [entry.name.replace(/\.\w+$/, "")] : [];
      });
    const files = existsSync(assets) ? readdirSync(assets).map((name) => name.replace(/\.\w+$/, "")) : [];
    // A name that could never be an address (feed.xml, _headers) cannot hide a note.
    return [...walk(app), ...files].filter((name) => slugify(name) === name);
  }

  it("finds the names inside route groups, beside metadata images and among public files", () => {
    const root = mkdtempSync(path.join(tmpdir(), "routes-"));
    try {
      for (const folder of ["app/(site)/(deep)/about", "app/_parts", "app/[slug]", "app/@modal", "app/feed.xml", "public"]) {
        mkdirSync(path.join(root, folder), { recursive: true });
      }
      for (const file of ["app/icon.tsx", "app/(site)/opengraph-image.png", "app/page.tsx", "app/layout.tsx", "public/humans.txt", "public/_headers"]) {
        writeFileSync(path.join(root, file), "");
      }
      expect(topLevelNames(path.join(root, "app"), path.join(root, "public")).sort()).toEqual(
        ["about", "humans", "icon", "opengraph-image"],
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // A note sits at the top of the blog, so a note named like a top-level route would be hidden by it.
  it("covers every top-level route a note's address could be", () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const routes = topLevelNames(path.join(root, "src/app"), path.join(root, "public"));
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) expect(isReserved(route), route).toBe(true);
  });

  it("leaves ordinary addresses alone", () => {
    expect(isReserved("a-like-is-a-pull-request")).toBe(false);
    expect(isReserved("studio-notes")).toBe(false);
  });
});
