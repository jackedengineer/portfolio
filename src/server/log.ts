type Field = string | number | boolean | null;

/**
 * One line per thing that happened, as JSON, so the host's log search can
 * filter on the event name. Pass ids and outcomes. Never pass note text, a
 * token or a cookie.
 */
export function logEvent(event: string, fields: Record<string, Field> = {}): void {
  console.info(JSON.stringify({ event, at: new Date().toISOString(), ...fields }));
}

/**
 * A short code for a failure, safe to log: the Postgres error code if there
 * is one. The error's message is never used, because Drizzle's message for a
 * failed query includes the query's values, and here those are note text.
 */
export function errorCode(error: unknown): string {
  for (let cause: unknown = error; typeof cause === "object" && cause !== null; cause = "cause" in cause ? cause.cause : null) {
    if ("code" in cause && typeof cause.code === "string") return cause.code;
  }
  return "unknown";
}
