import type { MouseEvent } from "react";

/**
 * For a note's rendered text shown inside the studio. A link followed there
 * would replace the editor, so it is opened beside it. A link to a place in
 * the same text is left alone.
 */
export function openBeside(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || link.getAttribute("href")?.startsWith("#")) return;
  event.preventDefault();
  window.open(link.href, "_blank", "noopener");
}
