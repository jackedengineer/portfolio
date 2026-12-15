import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";

import { type Drawing, RENDER_BUDGET_MS, type TreeAnswer } from "@/lib/markdown-shared";
import { errorCode, logEvent } from "@/server/log";
import { onWorkers } from "@/server/runtime";

/**
 * What drawing a note comes to, for every caller on the site: the public
 * note page, and the studio's preview, history and publishing. "too-heavy" is
 * a text that takes too long or is nested too deep, and the owner can fix it.
 * "could-not" is anything else.
 */
export type DrawOutcome = { status: "drawn"; drawing: Drawing } | { status: "too-heavy" } | { status: "could-not" };

type Drawer = { draw: (source: string) => Promise<TreeAnswer> };

/*
  The drawing Worker runs on the same thread as the site's, so nothing here
  can cut a drawing short while it runs. The site's clock still moves across
  the call, so the time it took is measured, and an answer that came after the
  limit counts as too heavy even if it was drawn. The platform ends a drawing
  at the drawing Worker's own CPU limit, which arrives here as a late error.
  ADR-005 has the whole of it.
*/
async function timed(drawer: Drawer, source: string, withinMs: number): Promise<DrawOutcome> {
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // For a drawing Worker that answers on another thread, or not at all: stop waiting at the limit.
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), withinMs);
  });
  try {
    const reply = await Promise.race([
      // Called inside then(), so a call that throws before it starts is an error like any other.
      Promise.resolve()
        .then(() => drawer.draw(source))
        .then(
          (answer) => ({ answer }),
          (error: unknown) => ({ error }),
        ),
      late,
    ]);
    const ms = Date.now() - start;
    if (reply === "late" || ms > withinMs) return heavy("too-slow", source, ms);
    if ("error" in reply) {
      logEvent("note.render", { outcome: "failed", code: errorCode(reply.error), ms });
      return { status: "could-not" };
    }
    if (reply.answer.status === "too-deep") return heavy("too-deep", source, ms);
    return { status: "drawn", drawing: reply.answer.drawing };
  } finally {
    clearTimeout(timer);
  }
}

function heavy(why: "too-slow" | "too-deep", source: string, ms: number): DrawOutcome {
  // The length and not the text: a note is never logged.
  logEvent("note.render", { outcome: "too-heavy", why, length: source.length, ms });
  return { status: "too-heavy" };
}

/**
 * Draw a note's Markdown as an HTML tree, within `withinMs` of the site's
 * clock. On Workers the drawing Worker draws it. Without one, a production
 * build refuses, and anything else draws in process.
 */
export async function draw(source: string, { withinMs = RENDER_BUDGET_MS } = {}): Promise<DrawOutcome> {
  const drawer = onWorkers() ? getCloudflareContext().env.RENDER : undefined;
  if (drawer) return timed(drawer, source, withinMs);
  /*
    In process, for tests and `pnpm dev`. The test is on NODE_ENV by itself, which a build fixes, so that a
    production build leaves this branch, and the Markdown libraries it loads, out of the bundle.
  */
  if (process.env.NODE_ENV !== "production") {
    if (!onWorkers()) {
      const start = Date.now();
      try {
        const { drawInProcess } = await import("@/lib/markdown-inline");
        const answer = await drawInProcess(source, withinMs);
        if (answer.status === "drawn") return answer;
        return heavy(answer.status, source, Date.now() - start);
      } catch (error) {
        logEvent("note.render", { outcome: "failed", code: errorCode(error), ms: Date.now() - start });
        return { status: "could-not" };
      }
    }
  }
  logEvent("note.render", { outcome: "no-drawer" });
  return { status: "could-not" };
}
