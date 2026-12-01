DROP INDEX "dispatcher_row_tasks_code_idx";--> statement-breakpoint
CREATE INDEX "dispatcher_row_tasks_code_weld_idx" ON "dispatcher_row_tasks" USING btree ("code","weld_joint_id");