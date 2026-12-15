import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Drawing, TreeAnswer } from "@/lib/markdown-shared";

vi.mock("server-only", () => ({}));

const context: { env: { RENDER?: { draw: (source: string) => Promise<TreeAnswer> } } } = { env: {} };
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => context }));

const logged: Array<Record<string, unknown>> = [];
vi.mock("@/server/log", async (original) => ({
  ...(await original<typeof import("@/server/log")>()),
  logEvent: (event: string, fields: Record<string, unknown> = {}) => logged.push({ event, ...fields }),
}));

const { draw } = await import("./draw");

const drawing: Drawing = { tree: { type: "root", children: [] }, toc: [] };

/** A drawing Worker that answers after `ms` of the site's clock. */
function drawer(answer: () => Promise<TreeAnswer>, ms: number) {
  return {
    draw: vi.fn(async () => {
      try {
        return await answer();
      } finally {
        vi.setSystemTime(Date.now() + ms);
      }
    }),
  };
}

describe("draw", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    logged.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    context.env = {};
  });

  describe("with the drawing Worker", () => {
    it("gives back what it drew in time", async () => {
      context.env.RENDER = drawer(async () => ({ status: "drawn", drawing }), 300);
      expect(await draw("Text.")).toEqual({ status: "drawn", drawing });
      expect(context.env.RENDER.draw).toHaveBeenCalledWith("Text.");
    });

    it("answers too heavy when the answer came after the limit, though it was drawn", async () => {
      context.env.RENDER = drawer(async () => ({ status: "drawn", drawing }), 4_001);
      expect(await draw("Text.")).toEqual({ status: "too-heavy" });
      expect(logged).toContainEqual(expect.objectContaining({ event: "note.render", outcome: "too-heavy", why: "too-slow" }));
    });

    it("keeps to a shorter limit when asked, as publishing does", async () => {
      context.env.RENDER = drawer(async () => ({ status: "drawn", drawing }), 2_001);
      expect(await draw("Text.", { withinMs: 2_000 })).toEqual({ status: "too-heavy" });
    });

    it("answers too heavy for text nested too deep, however quickly", async () => {
      context.env.RENDER = drawer(async () => ({ status: "too-deep" }), 5);
      expect(await draw("> > >")).toEqual({ status: "too-heavy" });
      expect(logged).toContainEqual(
        expect.objectContaining({ event: "note.render", outcome: "too-heavy", why: "too-deep", length: 5 }),
      );
    });

    it("answers too heavy for an error that came after the limit, which is how a drawing ended by its CPU limit arrives", async () => {
      context.env.RENDER = drawer(async () => Promise.reject(new Error("Worker exceeded CPU time limit.")), 5_000);
      expect(await draw("Text.")).toEqual({ status: "too-heavy" });
    });

    it("answers could not for an error that came quickly", async () => {
      context.env.RENDER = drawer(async () => Promise.reject(new Error("Network connection lost.")), 20);
      expect(await draw("Text.")).toEqual({ status: "could-not" });
      expect(logged).toContainEqual(expect.objectContaining({ event: "note.render", outcome: "failed" }));
    });

    it("answers could not when the call to the drawing Worker throws before it starts", async () => {
      context.env.RENDER = {
        draw: vi.fn(() => {
          throw new Error("Service binding unavailable.");
        }),
      };
      expect(await draw("Text.")).toEqual({ status: "could-not" });
      expect(logged).toContainEqual(expect.objectContaining({ event: "note.render", outcome: "failed" }));
    });

    it("stops waiting at the limit when the drawing Worker keeps it waiting", async () => {
      vi.useRealTimers();
      context.env.RENDER = { draw: vi.fn(() => new Promise<TreeAnswer>(() => {})) };
      const start = performance.now();
      expect(await draw("Text.", { withinMs: 50 })).toEqual({ status: "too-heavy" });
      expect(performance.now() - start).toBeLessThan(1_000);
    });

    it("logs no part of the text", async () => {
      context.env.RENDER = drawer(async () => ({ status: "too-deep" }), 5);
      await draw("A secret draft.");
      expect(JSON.stringify(logged)).not.toContain("secret");
    });
  });

  describe("without the drawing Worker", () => {
    it("refuses in a production build", async () => {
      vi.stubEnv("NODE_ENV", "production");
      expect(await draw("Text.")).toEqual({ status: "could-not" });
      expect(logged).toContainEqual(expect.objectContaining({ event: "note.render", outcome: "no-drawer" }));
    });

    it("draws in process outside production, as tests and pnpm dev do", async () => {
      vi.useRealTimers();
      vi.stubGlobal("navigator", { userAgent: "Node.js/22" });
      const outcome = await draw("## A heading");
      expect(outcome.status).toBe("drawn");
    });

    it("answers could not when drawing in process fails for a reason other than the limits", async () => {
      vi.useRealTimers();
      vi.stubGlobal("navigator", { userAgent: "Node.js/22" });
      vi.doMock("@/lib/markdown-inline", () => ({
        drawInProcess: () => Promise.reject(new TypeError("A bug in the renderer.")),
      }));
      try {
        expect(await draw("Text.")).toEqual({ status: "could-not" });
        expect(logged).toContainEqual(expect.objectContaining({ event: "note.render", outcome: "failed" }));
      } finally {
        vi.doUnmock("@/lib/markdown-inline");
      }
    });

    it("keeps the in-process time limit", async () => {
      vi.useRealTimers();
      vi.stubGlobal("navigator", { userAgent: "Node.js/22" });
      expect(await draw(`${"*a ".repeat(20_000)}b${" a*".repeat(20_000)}`, { withinMs: 100 })).toEqual({
        status: "too-heavy",
      });
    });
  });
});
