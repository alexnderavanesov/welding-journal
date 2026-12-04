CREATE TABLE "line_program_overview_revisions" (
	"identity_key" text PRIMARY KEY NOT NULL,
	"source_revision" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "derived_calculation_state" ADD COLUMN "line_overview_tracked_revision" integer DEFAULT -1 NOT NULL;--> statement-breakpoint
ALTER TABLE "derived_calculation_state" ADD COLUMN "line_overview_floor" integer DEFAULT -1 NOT NULL;