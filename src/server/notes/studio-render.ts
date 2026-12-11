import { RENDER_BUDGET_MS, RenderRefused, renderMarkdown } from "@/lib/markdown";
import { errorCode, logEvent } from "@/server/log";

import type { StudioRender } from "./types";

/**
 * How long a note may take to draw if it is to be published: half of what a
 * public page allows, so that a note which passes here has room to spare there.
 */
export const PUBLISH_BUDGET_MS = RENDER_BUDGET_MS / 2;

/**
 * Render text for the studio with the function the public page uses, so what
 * the owner sees cannot drift from what readers will. A text the renderer
 * gives up on is an answer here and not an error: the editor has to open all
 * the same, or the text could never be changed.
 */
export async function renderForStudio(body: string, withinMs = RENDER_BUDGET_MS): Promise<StudioRender> {
  try {
    return { status: "rendered", content: (await renderMarkdown(body, { withinMs })).content };
  } catch (error) {
    if (error instanceof RenderRefused) {
      logEvent("note.render", { outcome: "too-heavy", why: error.reason, length: body.length });
      return { status: "too-heavy" };
    }
    logEvent("note.render", { outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}
