ALTER TABLE "generated_documents" ADD COLUMN "journal_project" text;--> statement-breakpoint
ALTER TABLE "generated_documents" ADD COLUMN "journal_subtitle" text;--> statement-breakpoint
ALTER TABLE "generated_documents" ADD COLUMN "journal_line" text;--> statement-breakpoint
ALTER TABLE "generated_documents" ADD COLUMN "journal_options" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "generated_documents_journal_line_idx" ON "generated_documents" USING btree (lower("journal_project"),lower("journal_subtitle"),lower("journal_line")) WHERE "generated_documents"."journal_line" is not null;