import { z } from "zod";

type Source = Record<string, string | undefined>;

const required = (rule: string) => ({ error: (issue: { input?: unknown }) => (issue.input === undefined ? "is not set" : rule) });

const databaseSchema = z.object({
  DATABASE_URL: z
    .string(required("must be text"))
    .regex(/^postgres(ql)?:\/\/\S+$/, "must be a postgres:// connection string"),
});

const longEnough = "must be at least 32 characters";

const authSchema = z.object({
  BETTER_AUTH_SECRET: z.string(required("must be text")).min(32, longEnough),
  STUDIO_SETUP_TOKEN: z.string().min(32, longEnough).optional(),
});

/*
  The message names each variable and what is wrong with it, and never repeats
  a value: these are secrets, and the message ends up in logs.
*/
function read<Schema extends z.ZodObject>(schema: Schema, source: Source): z.infer<Schema> {
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value !== ""));
  const result = schema.safeParse(present);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
  throw new Error(`The environment is not usable: ${problems.join("; ")}`);
}

export function readDatabaseEnv(source: Source = process.env) {
  return read(databaseSchema, source);
}

export function readAuthEnv(source: Source = process.env) {
  return read(authSchema, source);
}
