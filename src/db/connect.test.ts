import { afterEach, describe, expect, it, vi } from "vitest";

import { connect } from "./connect";

const URL = "postgres://user:password@localhost:5432/portfolio_test";

/* pg-cloudflare reports its own socket closing, at the end of a request, with exactly this error. */
const closedAtRequestEnd = () => new TypeError("This socket has been closed.");

describe("errors on idle connections", () => {
  afterEach(() => vi.restoreAllMocks());

  it("through Hyperdrive, a socket closed at the end of the request is not logged", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { pool } = connect(URL, { throughHyperdrive: true });
    pool.emit("error", closedAtRequestEnd());
    expect(logged).not.toHaveBeenCalled();
    await pool.end();
  });

  it("through Hyperdrive, any other error is logged, without its message", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { pool } = connect(URL, { throughHyperdrive: true });
    pool.emit("error", new Error("password authentication failed for user app"));
    expect(logged).toHaveBeenCalledWith(JSON.stringify({ event: "database.pool_error" }));
    await pool.end();
  });

  it("under Node, every error is logged", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { pool } = connect(URL);
    pool.emit("error", closedAtRequestEnd());
    expect(logged).toHaveBeenCalledOnce();
    await pool.end();
  });
});
