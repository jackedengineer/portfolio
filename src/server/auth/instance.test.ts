import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const current: { ctx: object; env: object } = { ctx: {}, env: {} };
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => current }));
/* Each request's own database handle, so the test can see which one the sign-in service holds. */
vi.mock("@/db/client", () => ({ getDb: () => ({ forRequest: current.ctx }) }));
const built: { studioUrl?: string } = {};
vi.mock("./auth", () => ({
  createAuth: (db: unknown, settings: { clientAddressHeader: string; studioUrl: string }) => {
    built.studioUrl = settings.studioUrl;
    return { db, header: settings.clientAddressHeader };
  },
}));

describe("getAuth", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
    delete (globalThis as { jackedengineerAuth?: unknown }).jackedengineerAuth;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("on Workers, builds one sign-in service per request, on that request's database", async () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    const { getAuth } = await import("./instance");
    current.ctx = {};
    const first = getAuth();
    expect(getAuth()).toBe(first);
    expect(first).toEqual({ db: { forRequest: current.ctx }, header: "cf-connecting-ip" });

    current.ctx = {};
    const second = getAuth();
    expect(second).not.toBe(first);
    expect(second).toEqual({ db: { forRequest: current.ctx }, header: "cf-connecting-ip" });
  });

  it("under Node, keeps one for the process", async () => {
    vi.stubGlobal("navigator", { userAgent: "Node.js/22" });
    const { getAuth } = await import("./instance");
    const first = getAuth();
    current.ctx = {};
    expect(getAuth()).toBe(first);
    expect(first).toMatchObject({ header: "x-forwarded-for" });
  });

  it("is bound to the blog's address, where the studio is, and not the portfolio's", async () => {
    vi.stubGlobal("navigator", { userAgent: "Node.js/22" });
    const { getAuth } = await import("./instance");
    getAuth();
    expect(built.studioUrl).toBe("http://blog.localhost:3000");
  });
});
