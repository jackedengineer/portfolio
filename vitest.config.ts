import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@content": path.resolve(import.meta.dirname, "content"),
    },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
    // The two origins the build would fix in place (src/lib/addresses.ts).
    env: { NEXT_PUBLIC_SITE_URL: "http://localhost:3000", NEXT_PUBLIC_BLOG_URL: "http://blog.localhost:3000" },
  },
});
