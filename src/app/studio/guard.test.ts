import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/*
  Nothing stands in front of the studio: each page checks the session itself, as each action does
  (actions.test.tsx). The guarded layout checks too, but a request can ask for a page without its layout,
  so the layout's check is not enough on its own.
  https://nextjs.org/docs/app/guides/authentication#layouts-and-auth-checks
*/
const studio = import.meta.dirname;
const pages = readdirSync(studio, { recursive: true, encoding: "utf8" }).filter((file) => path.basename(file) === "page.tsx");
/** The two pages a signed-out visitor is meant to reach. */
const OPEN = new Set([path.join("sign-in", "page.tsx"), path.join("setup", "page.tsx")]);

describe("the studio's pages", () => {
  it("are all either open on purpose or in the guarded group", () => {
    expect(pages.length).toBeGreaterThan(OPEN.size);
    for (const page of pages) {
      expect(OPEN.has(page) || page.startsWith(`(guarded)${path.sep}`), page).toBe(true);
    }
  });

  it.each(pages.filter((page) => !OPEN.has(page)))("%s checks the session itself", (page) => {
    expect(readFileSync(path.join(studio, page), "utf8")).toMatch(/await requireOwner\(\)/);
  });
});
