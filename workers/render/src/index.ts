import { WorkerEntrypoint } from "cloudflare:workers";

import type { TreeAnswer } from "../../../src/lib/markdown-shared";
import { drawTree } from "../../../src/lib/markdown-tree";

/*
  The drawing Worker: Markdown in, an HTML tree out, for the site's Worker
  only. It has no address of its own and is reached through the site's
  RENDER binding. It carries the Markdown libraries so the site does not, and
  its CPU limit is its own (wrangler.jsonc beside this folder). The site
  measures how long each call took and keeps the time limit (ADR-005).
*/
export default class Render extends WorkerEntrypoint {
  /** Nothing is served to a browser. */
  override async fetch(): Promise<Response> {
    return new Response(null, { status: 404 });
  }

  async draw(source: string): Promise<TreeAnswer> {
    return drawTree(source);
  }
}
