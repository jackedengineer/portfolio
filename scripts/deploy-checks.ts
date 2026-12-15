import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/*
  The adapter copies every .env file it finds (.env, .env.local, .env.production and the rest) into the
  Worker, where they fill process.env. A developer's .env.local holds the database owner's address and the
  sign-in secrets, so a deploy refuses to run beside one. .env.example holds no values and is not read.
*/
export function envFiles(folder: string): string[] {
  return readdirSync(folder)
    .filter((name) => /^\.env(\..+)?$/.test(name) && name !== ".env.example")
    .sort();
}

/**
 * Names of the settings a build put into the Worker (the adapter's next-env.mjs) that are not public, each
 * with the mode it is for. Names only: values are never read out.
 */
export async function bundledSecrets(nextEnvFile: string): Promise<string[]> {
  const modes = (await import(pathToFileURL(path.resolve(nextEnvFile)).href)) as Record<string, Record<string, string>>;
  return Object.entries(modes).flatMap(([mode, settings]) =>
    Object.keys(settings)
      .filter((name) => !name.startsWith("NEXT_PUBLIC_"))
      .map((name) => `${name} (${mode})`),
  );
}
