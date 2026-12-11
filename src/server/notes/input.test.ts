import { describe, expect, it } from "vitest";

import { draftInput } from "./input";
import { BODY_LIMIT } from "./limits";

const id = "3f0c1a52-8f0e-4b7a-9d0c-2a5b7e1c9f10";
const good = {
  id,
  baseVersion: 3,
  fields: { title: "A title", summary: "A summary.", topic: "Systems", project: "merge", body: "Some **text**.\n\nMore." },
};
const withField = (name: string, value: unknown) => ({ ...good, fields: { ...good.fields, [name]: value } });

describe("the input of a save", () => {
  it("accepts a note's fields as the editor sends them", () => {
    expect(draftInput.parse(good)).toEqual(good);
  });

  it("accepts an empty note, because a draft starts that way", () => {
    const empty = { ...good, fields: { title: "", summary: "", topic: null, project: null, body: "" } };
    expect(draftInput.parse(empty)).toEqual(empty);
  });

  it("stores an emptied topic or project as none", () => {
    expect(draftInput.parse(withField("topic", "  ")).fields.topic).toBeNull();
    expect(draftInput.parse(withField("project", "")).fields.project).toBeNull();
  });

  it("accepts a body at the limit and refuses one character more", () => {
    expect(draftInput.safeParse(withField("body", "a".repeat(BODY_LIMIT))).success).toBe(true);
    expect(draftInput.safeParse(withField("body", "a".repeat(BODY_LIMIT + 1))).success).toBe(false);
  });

  it.each([
    ["a title over 200 characters", withField("title", "a".repeat(201))],
    ["a summary over 500 characters", withField("summary", "a".repeat(501))],
    ["a topic over 60 characters", withField("topic", "a".repeat(61))],
    ["a project over 60 characters", withField("project", "a".repeat(61))],
    ["a title that runs over two lines", withField("title", "One\nTwo")],
    ["a summary that runs over two lines", withField("summary", "One\r\nTwo")],
    ["a topic that runs over two lines", withField("topic", "One\nTwo")],
    ["a NUL character, which Postgres cannot store", withField("body", "before\u0000after")],
    ["a NUL character in the title", withField("title", "a\u0000b")],
    ["a body that is not text", withField("body", { toString: "x" })],
    ["a missing field", { ...good, fields: { title: "A", summary: "B", topic: null, project: null } }],
    ["a field the editor does not have", withField("slug", "chosen-here")],
    ["a key beside the fields", { ...good, sample: true }],
    ["an id that is not a uuid", { ...good, id: "1 or 1=1" }],
    ["a version of zero", { ...good, baseVersion: 0 }],
    ["a version that is not whole", { ...good, baseVersion: 1.5 }],
    ["a version sent as text", { ...good, baseVersion: "3" }],
    ["nothing at all", undefined],
    ["a list", []],
  ])("refuses %s", (_name, input) => {
    expect(draftInput.safeParse(input).success).toBe(false);
  });
});
