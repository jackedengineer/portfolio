/** Where a connection string points. Holds nothing secret, so it is safe to print. */
export type DatabaseTarget = { name: string; host: string; local: boolean };

const THIS_MACHINE = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Read the database name and host out of a connection string, the way the
 * driver will: a `host` query parameter overrides the host, and the name is
 * percent-decoded. An address that does not parse is never repeated in the
 * error, because it holds a password.
 */
export function databaseTarget(url: string): DatabaseTarget {
  let name: string;
  let host: string;
  try {
    const parsed = new URL(url);
    name = decodeURIComponent(parsed.pathname.slice(1));
    host = parsed.searchParams.get("host") ?? parsed.hostname;
  } catch {
    throw new Error("The database address does not parse as a URL");
  }
  // A host that starts with a slash is a Unix socket on this machine.
  return { name, host, local: THIS_MACHINE.has(host) || host.startsWith("/") };
}

/**
 * Refuse to go on unless the database is plainly a throwaway: named with
 * "e2e" or "test" as a whole word, and on this machine unless allowRemote.
 */
export function assertDisposableDatabase(url: string, options: { allowRemote?: boolean } = {}): DatabaseTarget {
  const target = databaseTarget(url);
  if (!/(^|[_-])(e2e|test)($|[_-])/i.test(target.name)) {
    throw new Error(
      `Refusing to wipe the database "${target.name}": its name must contain "e2e" or "test" as a whole word, like "portfolio_e2e".`,
    );
  }
  if (!target.local && !options.allowRemote) {
    throw new Error(
      `Refusing to wipe a database on ${target.host}: it is not on this machine. Set E2E_ALLOW_REMOTE_DATABASE=1 if you mean it.`,
    );
  }
  return target;
}
