import { pageOf } from "@/lib/markdown";
import { RENDER_BUDGET_MS } from "@/lib/markdown-shared";
import { draw } from "@/server/render/draw";

import type { StudioRender } from "./types";

/**
 * How long a note may take to draw if it is to be published: half of what a
 * public page allows, so that a note which passes here has room to spare there.
 */
export const PUBLISH_BUDGET_MS = RENDER_BUDGET_MS / 2;

/**
 * Draw text for the studio with the function the public page uses, so what
 * the owner sees cannot drift from what readers will. A text that cannot be
 * drawn is an answer here and not an error: the editor has to open all the
 * same, or the text could never be changed. draw() logs why.
 */
export async function renderForStudio(body: string, withinMs = RENDER_BUDGET_MS): Promise<StudioRender> {
  const outcome = await draw(body, { withinMs });
  if (outcome.status === "drawn") return { status: "rendered", content: pageOf(outcome.drawing).content };
  return { status: outcome.status === "too-heavy" ? "too-heavy" : "failed" };
}
