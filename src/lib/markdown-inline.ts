import { createContext, Script } from "node:vm";

import { RENDER_BUDGET_MS, type TreeAnswer } from "./markdown-shared";
import { forgetHighlighter, getHighlighter, treeOf } from "./markdown-tree";

/*
  Drawing in process, for tests and `pnpm dev`, which have no drawing Worker.
  Only Node has node:vm, so only Node loads this file: src/server/render/draw.ts
  imports it outside production builds alone.
*/

export type InProcessAnswer = TreeAnswer | { status: "too-slow" };

const sandbox = createContext({});
const callWork = new Script("work()");

/**
 * Draw a text with a time limit. Markdown that costs the parser the square of
 * its length is easy to write by accident, so Node stops the work at the
 * limit wherever it has got to.
 */
export async function drawInProcess(source: string, withinMs = RENDER_BUDGET_MS): Promise<InProcessAnswer> {
  const shiki = await getHighlighter();
  sandbox.work = () => treeOf(source, shiki);
  try {
    return callWork.runInContext(sandbox, { timeout: withinMs }) as TreeAnswer;
  } catch (error) {
    if ((error as { code?: unknown }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      forgetHighlighter();
      return { status: "too-slow" };
    }
    if (error instanceof RangeError) return { status: "too-deep" };
    throw error;
  } finally {
    sandbox.work = undefined;
  }
}
