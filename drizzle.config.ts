import { defineConfig } from "drizzle-kit";

// drizzle-kit does not read .env files, so load the one Next.js uses for local work.
try {
  process.loadEnvFile(".env.local");
} catch {
  // No local file: the variables come from the shell, as they do in CI and on the host.
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
});
