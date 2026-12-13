-- A step's key becomes its place in its run, and `id` loses its index: every step paid a written row for
-- each of the two. The unique index that held the identity becomes the key as it stands (no rebuild).
ALTER TABLE "workflow_run_steps" DROP CONSTRAINT "workflow_run_steps_pkey";--> statement-breakpoint
ALTER TABLE "workflow_run_steps" ADD CONSTRAINT "workflow_run_steps_run_id_step_name_kind_step_index_pk" PRIMARY KEY USING INDEX "idx_workflow_run_steps_identity";
