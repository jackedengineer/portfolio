import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/*
  The automated accessibility check cannot judge the contrast of text that sits
  over the page's grid, because the grid is a background image. So the colours
  are checked here by calculation, against every surface text is set on. A
  redesign that changes a colour in theme.css runs into this first.
  https://www.w3.org/TR/WCAG22/#contrast-minimum
*/

const css = readFileSync(new URL("./theme.css", import.meta.url), "utf8");

function colour(name: string): string {
  const found = new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})\\b`, "i").exec(css);
  if (!found) throw new Error(`theme.css has no six-digit --color-${name}`);
  return found[1];
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe("the theme's colours", () => {
  it("calculates contrast as the standard does", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  // The grid's own colour is the worst a letter can have behind it: a line of the grid runs through it.
  const surfaces = ["paper", "grid", "sheet", "mark", "mark-soft"];
  const text = ["ink", "dim", "pen-deep"];

  it.each(text.flatMap((ink) => surfaces.map((surface) => [ink, surface])))(
    "%s can be read on %s",
    (ink, surface) => {
      expect(contrast(colour(ink), colour(surface))).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(text)("%s can be read on white", (ink) => {
    expect(contrast(colour(ink), "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("paper can be read on ink, as on a button", () => {
    expect(contrast(colour("paper"), colour("ink"))).toBeGreaterThanOrEqual(4.5);
  });

  it("the loud pen is kept for large or decorative marks: it passes on paper, not on the grid", () => {
    expect(contrast(colour("pen"), colour("paper"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colour("pen"), colour("grid"))).toBeGreaterThanOrEqual(3);
  });
});
