import { RenderRefused, renderMarkdown } from "@/lib/markdown";
import { errorCode, logEvent } from "@/server/log";

import type { StudioRender } from "./types";

/**
 * Render text for the studio with the function the public page uses, so what
 * the owner sees cannot drift from what readers will. A text the renderer
 * gives up on is an answer here and not an error: the editor has to open all
 * the same, or the text could never be changed.
 */
export async function renderForStudio(body: string): Promise<StudioRender> {
  try {
    return { status: "rendered", content: (await renderMarkdown(body)).content };
  } catch (error) {
    if (error instanceof RenderRefused) {
      logEvent("note.render", { outcome: "too-heavy", why: error.reason, length: body.length });
      return { status: "too-heavy" };
    }
    logEvent("note.render", { outcome: "failed", code: errorCode(error) });
    return { status: "failed" };
  }
}
