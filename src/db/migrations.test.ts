import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/*
  A deploy migrates the database before the new Workers go live, so for a minute the old Workers run against
  the new schema; a failed deploy can leave them there for longer (docs/runbook.md, "Deploying"). Migrations
  therefore only add (spec/SPEC-cloudflare-hosting.md, "Always"). Removing or narrowing something takes two
  deploys: stop using it, then remove it, and the second needs the owner's say. This finds statements that
  would break the Workers already live.
*/
const BREAKS_LIVE_WORKERS: [string, RegExp][] = [
  ["drops something", /\bdrop\b/i],
  ["renames something", /\brename\b/i],
  ["changes a column's type", /\balter\s+column\b[\s\S]*\btype\b/i],
  ["makes a column required", /\bset\s+not\s+null\b/i],
  // Inserts from the old Workers leave the new column out.
  ["adds a required column with no default", /\badd\s+column\b(?![\s\S]*\bdefault\b)[\s\S]*\bnot\s+null\b/i],
  ["changes or removes rows", /\b(truncate|delete\s+from|update\s+\S+\s+set)\b/i],
];

/* A rule on a table the same migration creates is fine: no Worker has written to it yet. */
const NARROWS_A_TABLE: [string, RegExp][] = [
  ["adds a rule to a table that has rows", /^\s*alter\s+table\s+(?:only\s+)?("[^"]+"(?:\."[^"]+")?|\S+)\s+add\s+constraint\b/i],
  ["adds a unique index to a table that has rows", /^\s*create\s+unique\s+index\b[\s\S]*?\bon\s+(?:only\s+)?("[^"]+"(?:\."[^"]+")?|\S+)/i],
];

/** A table name as written, without quotes or the public schema. */
const tableName = (written: string) => written.replaceAll('"', "").replace(/^public\./i, "").toLowerCase();

/** What each statement in a migration does that the Workers already live could not cope with. */
function breaksLiveWorkers(sql: string): string[] {
  const statements = sql.split(/--> statement-breakpoint|;/);
  const created = new Set(
    statements.flatMap((statement) => {
      const match = /^\s*create\s+table\s+(?:if\s+not\s+exists\s+)?("[^"]+"(?:\."[^"]+")?|\S+)/i.exec(statement);
      return match ? [tableName(match[1])] : [];
    }),
  );
  return statements.flatMap((statement) => [
    ...BREAKS_LIVE_WORKERS.filter(([, pattern]) => pattern.test(statement)).map(([what]) => what),
    ...NARROWS_A_TABLE.flatMap(([what, pattern]) => {
      const match = pattern.exec(statement);
      return match && !created.has(tableName(match[1])) ? [what] : [];
    }),
  ]);
}

describe("breaksLiveWorkers", () => {
  it.each([
    ['ALTER TABLE "note" DROP COLUMN "summary";', "drops something"],
    ['DROP TABLE "redirect";', "drops something"],
    ['ALTER TABLE "note" ALTER COLUMN "title" DROP DEFAULT;', "drops something"],
    ['ALTER TABLE "note" RENAME COLUMN "title" TO "heading";', "renames something"],
    ['ALTER TABLE "note" ALTER COLUMN "no" SET DATA TYPE bigint;', "changes a column's type"],
    ['ALTER TABLE "note" ALTER COLUMN "summary" SET NOT NULL;', "makes a column required"],
    ['ALTER TABLE "note" ADD COLUMN "lede" text NOT NULL;', "adds a required column with no default"],
    ['DELETE FROM "redirect";', "changes or removes rows"],
    ["UPDATE \"note\" SET \"title\" = '';", "changes or removes rows"],
    ['ALTER TABLE "note" ADD CONSTRAINT "note_title_short" CHECK (length("title") < 200);', "adds a rule to a table that has rows"],
    ['ALTER TABLE "public"."note" ADD CONSTRAINT "note_summary_unique" UNIQUE("summary");', "adds a rule to a table that has rows"],
    ['CREATE UNIQUE INDEX "note_title_idx" ON "note" USING btree ("title");', "adds a unique index to a table that has rows"],
    ['ALTER TABLE "revision" ADD CONSTRAINT "revision_fk" FOREIGN KEY ("note_id") REFERENCES "public"."note"("id");', "adds a rule to a table that has rows"],
  ])("finds %s", (sql, what) => {
    expect(breaksLiveWorkers(sql)).toContain(what);
  });

  it.each([
    'CREATE TABLE "x" ("id" uuid PRIMARY KEY NOT NULL, "note_id" uuid NOT NULL);',
    'ALTER TABLE "note" ADD COLUMN "slug_chosen" boolean DEFAULT false NOT NULL;',
    'ALTER TABLE "note" ADD COLUMN "lede" text;',
    'CREATE TABLE "x" ("note_id" uuid);--> statement-breakpoint\nALTER TABLE "x" ADD CONSTRAINT "x_fk" FOREIGN KEY ("note_id") REFERENCES "public"."note"("id") ON DELETE cascade;',
    'CREATE INDEX "x_note" ON "note" ("title");',
    'CREATE TABLE "x" ("id" uuid NOT NULL);--> statement-breakpoint\nALTER TABLE "x" ADD CONSTRAINT "x_id_unique" UNIQUE("id");',
    'CREATE TABLE "x" ("id" uuid NOT NULL);--> statement-breakpoint\nCREATE UNIQUE INDEX "x_one" ON "x" USING btree ("id");',
  ])("passes %s", (sql) => {
    expect(breaksLiveWorkers(sql)).toEqual([]);
  });
});

describe("the migrations in drizzle/", () => {
  const folder = path.join(process.cwd(), "drizzle");
  const files = readdirSync(folder).filter((name) => name.endsWith(".sql"));

  it("are there", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)("%s only adds", (file) => {
    expect(breaksLiveWorkers(readFileSync(path.join(folder, file), "utf8"))).toEqual([]);
  });
});
