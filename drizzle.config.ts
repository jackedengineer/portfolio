import { defineConfig } from "drizzle-kit";

// drizzle-kit does not read .env files, so load the one Next.js uses for local work.
try {
  process.loadEnvFile(".env.local");
} catch (error) {
  // No local file is fine: the variables come from the shell, as they do in CI and on the host.
  const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
  if (!missing) throw error;
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
});
