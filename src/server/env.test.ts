import { describe, expect, it } from "vitest";

import { readAuthEnv, readDatabaseEnv } from "./env";

const url = "postgres://user:hunter2@db.example.com:5432/site";
const secret = "s".repeat(32);

describe("readDatabaseEnv", () => {
  it("returns the connection string", () => {
    expect(readDatabaseEnv({ DATABASE_URL: url })).toEqual({ DATABASE_URL: url });
  });

  it("names the variable when it is not set", () => {
    expect(() => readDatabaseEnv({})).toThrow("DATABASE_URL is not set");
    expect(() => readDatabaseEnv({ DATABASE_URL: "" })).toThrow("DATABASE_URL is not set");
  });

  it("names the variable, and keeps its value out of the message, when it is malformed", () => {
    const attempt = () => readDatabaseEnv({ DATABASE_URL: "mysql://user:hunter2@host/db" });
    expect(attempt).toThrow(/DATABASE_URL must be a postgres:\/\/ connection string/);
    expect(attempt).not.toThrow(/hunter2/);
  });
});

describe("readAuthEnv", () => {
  it("returns the secret, and no setup token when none is set", () => {
    expect(readAuthEnv({ BETTER_AUTH_SECRET: secret })).toEqual({ BETTER_AUTH_SECRET: secret });
    expect(readAuthEnv({ BETTER_AUTH_SECRET: secret, STUDIO_SETUP_TOKEN: "" })).toEqual({ BETTER_AUTH_SECRET: secret });
  });

  it("refuses a secret shorter than 32 characters without repeating it", () => {
    const attempt = () => readAuthEnv({ BETTER_AUTH_SECRET: "too-short-secret" });
    expect(attempt).toThrow("BETTER_AUTH_SECRET must be at least 32 characters");
    expect(attempt).not.toThrow(/too-short-secret/);
  });

  it("refuses a missing secret", () => {
    expect(() => readAuthEnv({})).toThrow("BETTER_AUTH_SECRET is not set");
  });

  it("refuses a setup token shorter than 32 characters", () => {
    expect(() => readAuthEnv({ BETTER_AUTH_SECRET: secret, STUDIO_SETUP_TOKEN: "short" })).toThrow(
      "STUDIO_SETUP_TOKEN must be at least 32 characters",
    );
  });
});
