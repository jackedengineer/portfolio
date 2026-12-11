import { describe, expect, it } from "vitest";

import { securityHeaders } from "./security-headers";

const asMap = (production: boolean) => new Map(securityHeaders({ production }).map((h) => [h.key, h.value]));

describe("securityHeaders", () => {
  it("always sends the five basic headers", () => {
    for (const production of [true, false]) {
      const headers = asMap(production);
      expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(headers.get("X-Frame-Options")).toBe("DENY");
      expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
      expect(headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    }
  });

  it("limits scripts, frames, forms and the base address to the site itself", () => {
    const policy = asMap(true).get("Content-Security-Policy") ?? "";
    const directives = Object.fromEntries(policy.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)]));
    expect(directives["default-src"]).toEqual(["'self'"]);
    expect(directives["script-src"]).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directives["frame-ancestors"]).toEqual(["'none'"]);
    expect(directives["form-action"]).toEqual(["'self'"]);
    expect(directives["base-uri"]).toEqual(["'self'"]);
    expect(directives["object-src"]).toEqual(["'none'"]);
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toContain("*");
  });

  it("sends strict transport security in production only", () => {
    expect(asMap(true).get("Strict-Transport-Security")).toBe("max-age=31536000; includeSubDomains");
    expect(asMap(false).has("Strict-Transport-Security")).toBe(false);
  });

  it("loosens the script policy only for the development server, which needs eval and a websocket", () => {
    const policy = asMap(false).get("Content-Security-Policy") ?? "";
    expect(policy).toContain("'unsafe-eval'");
    expect(policy).toContain("ws:");
  });
});
