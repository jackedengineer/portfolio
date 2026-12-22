import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

/** The role the site connects as, through Hyperdrive. It reads and writes rows and cannot change tables. */
export const APP_ROLE = "jacked_app";

/** The SQL that creates the role and its grants, from scripts/db-app-role.sql. */
export function appRoleSql(): string {
  return readFileSync(path.resolve(import.meta.dirname, "../../scripts/db-app-role.sql"), "utf8");
}

/** A new password: 256 random bits, base64url, so a connection string carries it without escaping. */
export function newPassword(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * What Postgres stores for a SCRAM-SHA-256 password (RFC 5802, RFC 7677). Given to `ALTER ROLE … PASSWORD`,
 * it sets the password without the password itself reaching the server, or any log of the statement.
 * The password must be printable ASCII, which newPassword's are, so SASLprep leaves it as it is.
 */
export function scramVerifier(password: string, { salt = randomBytes(16), iterations = 4096 } = {}): string {
  if (!/^[\x20-\x7e]+$/.test(password)) throw new Error("The password must be printable ASCII");
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", salted).update("Server Key").digest();
  const b64 = (bytes: Buffer) => bytes.toString("base64");
  return `SCRAM-SHA-256$${iterations}:${b64(salt)}$${b64(storedKey)}:${b64(serverKey)}`;
}
