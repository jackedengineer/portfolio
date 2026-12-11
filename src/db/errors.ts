/**
 * The name of the constraint a failed statement broke, or undefined if the
 * error is something else. Drizzle wraps the driver's error, so this looks
 * through `cause`.
 */
export function violatedConstraint(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("constraint" in error && typeof error.constraint === "string") return error.constraint;
  return "cause" in error ? violatedConstraint(error.cause) : undefined;
}
