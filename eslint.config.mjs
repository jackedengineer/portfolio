import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  globalIgnores(["**/.next/**", "coverage/**", "**/next-env.d.ts", ".claude/**", "**/.open-next/**", "**/.wrangler/**", "cloudflare-env.d.ts"]),
  {
    // Only src/db may talk to a database driver. Everything else takes a Database handle.
    files: ["src/**/*.{ts,tsx}", "content/**/*.ts", "scripts/**/*.ts", "e2e/**/*.ts"],
    ignores: ["src/db/**"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: ["pg", "@electric-sql/pglite", "drizzle-orm/node-postgres", "drizzle-orm/pglite"].map((name) => ({
          name,
          message: "Import getDb from @/db/client, or take a Database argument, instead of a driver.",
        })),
      }],
    },
  },
]);
