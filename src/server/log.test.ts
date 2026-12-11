import { afterEach, describe, expect, it, vi } from "vitest";

import { errorCode, logEvent } from "./log";

afterEach(() => vi.restoreAllMocks());

describe("logEvent", () => {
  it("writes one line of JSON with the event name and a time", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    logEvent("note.saved", { note: "abc", ok: true });
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(info.mock.calls[0][0]))).toMatchObject({ event: "note.saved", note: "abc", ok: true, at: expect.any(String) });
  });
});

describe("errorCode", () => {
  it("finds the database's code under the wrapper", () => {
    const wrapped = new Error("Failed query: insert into note ... params: My private draft", { cause: Object.assign(new Error("duplicate key"), { code: "23505" }) });
    expect(errorCode(wrapped)).toBe("23505");
  });

  it("never returns the message, which can hold note text", () => {
    expect(errorCode(new Error("params: My private draft"))).toBe("unknown");
    expect(errorCode("a string")).toBe("unknown");
    expect(errorCode(null)).toBe("unknown");
  });
});
