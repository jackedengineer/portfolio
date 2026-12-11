CREATE TYPE "public"."revision_reason" AS ENUM('publish', 'autosave', 'restore');--> statement-breakpoint
CREATE TABLE "note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"topic" text,
	"project" text,
	"body" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"no" integer,
	"published_revision_id" uuid,
	"first_published_at" timestamp with time zone,
	"sample" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "note_slug_unique" UNIQUE("slug"),
	CONSTRAINT "note_no_unique" UNIQUE("no"),
	CONSTRAINT "note_slug_is_hyphenated_words" CHECK ("note"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "note_no_is_positive" CHECK ("note"."no" > 0),
	CONSTRAINT "note_published_is_numbered_and_dated" CHECK ("note"."published_revision_id" is null or ("note"."no" is not null and "note"."first_published_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "redirect" (
	"from_slug" text PRIMARY KEY NOT NULL,
	"note_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "revision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"note_id" uuid NOT NULL,
	"reason" "revision_reason" NOT NULL,
	"note_version" integer NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"topic" text,
	"project" text,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "note" ADD CONSTRAINT "note_published_revision_id_revision_id_fk" FOREIGN KEY ("published_revision_id") REFERENCES "public"."revision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "redirect" ADD CONSTRAINT "redirect_note_id_note_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."note"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision" ADD CONSTRAINT "revision_note_id_note_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."note"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "revision_note_created_idx" ON "revision" USING btree ("note_id","created_at");