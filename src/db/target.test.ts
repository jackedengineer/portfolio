import { describe, expect, it } from "vitest";

import { assertDisposableDatabase, databaseTarget } from "./target";

describe("databaseTarget", () => {
  it("reads the database name and host, and whether it is on this machine", () => {
    expect(databaseTarget("postgres://u:p@127.0.0.1:5432/portfolio_dev")).toEqual({ name: "portfolio_dev", host: "127.0.0.1", local: true });
    expect(databaseTarget("postgres://u:p@localhost/site")).toMatchObject({ local: true });
    expect(databaseTarget("postgres://u:p@ep-cool-1234.eu-central-1.aws.neon.tech/site")).toMatchObject({ local: false });
  });

  it("uses the host and the name the driver would really connect to", () => {
    expect(databaseTarget("postgres://u:p@localhost/x_e2e?host=db.example.com")).toMatchObject({ host: "db.example.com", local: false });
    expect(databaseTarget("postgres://u:p@localhost/prod%2ee2e")).toMatchObject({ name: "prod.e2e" });
  });

  it("never repeats the address when it does not parse", () => {
    const attempt = () => databaseTarget("postgres://user:pa/ss-SECRET@host:5432/portfolio_test");
    expect(attempt).toThrow("does not parse");
    expect(attempt).not.toThrow(/SECRET/);
    try {
      attempt();
    } catch (error) {
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain("SECRET");
    }
  });
});

describe("assertDisposableDatabase", () => {
  const local = (name: string) => `postgres://u:p@localhost:5432/${name}`;

  it.each(["portfolio_e2e", "portfolio-test", "e2e", "test_portfolio", "PORTFOLIO_E2E"])("allows %s on this machine", (name) => {
    expect(() => assertDisposableDatabase(local(name))).not.toThrow();
  });

  it.each(["latest", "contest_prod", "testimonials", "portfolio", "prod%2ee2e", ""])("refuses the name %j", (name) => {
    expect(() => assertDisposableDatabase(local(name))).toThrow("Refusing to wipe");
  });

  it("refuses a database on another machine unless told otherwise", () => {
    const remote = "postgres://u:p@db.example.com/portfolio_e2e";
    expect(() => assertDisposableDatabase(remote)).toThrow("not on this machine");
    expect(() => assertDisposableDatabase("postgres://u:p@localhost/portfolio_e2e?host=db.example.com")).toThrow("not on this machine");
    expect(() => assertDisposableDatabase(remote, { allowRemote: true })).not.toThrow();
  });
});
