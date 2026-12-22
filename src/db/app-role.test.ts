import { describe, expect, it } from "vitest";

import { APP_ROLE, appRoleSql, newPassword, scramVerifier } from "./app-role";

describe("scramVerifier", () => {
  it("matches a verifier computed independently from the RFC 7677 example's password and salt", () => {
    // Computed with Python's hashlib for this test, not with the code under test.
    const salt = Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64");
    expect(scramVerifier("pencil", { salt, iterations: 4096 })).toBe(
      "SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=",
    );
  });

  it("salts each verifier afresh, and never contains the password", () => {
    const password = newPassword();
    const first = scramVerifier(password);
    expect(first).toMatch(/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/);
    expect(scramVerifier(password)).not.toBe(first);
    expect(first).not.toContain(password);
  });
});

describe("newPassword", () => {
  it("is 256 random bits, in characters a connection string carries without escaping", () => {
    const passwords = new Set(Array.from({ length: 50 }, () => newPassword()));
    expect(passwords.size).toBe(50);
    for (const password of passwords) expect(password).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("the role's SQL", () => {
  // The statements, without their comments.
  const sql = appRoleSql().replace(/--.*$/gm, "").toLowerCase();

  it("grants rows and nothing else", () => {
    expect(sql).toContain(`grant select, insert, update, delete on all tables in schema public to ${APP_ROLE}`);
    expect(sql).not.toMatch(/\bgrant\s+all\b|\btruncate\b|\btrigger\b|\breferences\b|\bgrant\s+create\b/);
    expect(sql).not.toMatch(/\bsuperuser\b(?<!nosuperuser)|\bcreaterole\b(?<!nocreaterole)|\bcreatedb\b(?<!nocreatedb)/);
  });

  it("covers the tables later migrations add, and sets the role's own time limit", () => {
    expect(sql).toContain(`alter default privileges in schema public grant select, insert, update, delete on tables to ${APP_ROLE}`);
    expect(sql).toContain(`alter role ${APP_ROLE} set statement_timeout = '10s'`);
  });

  it("holds no password", () => {
    expect(sql).not.toMatch(/\bpassword\b/);
  });
});
