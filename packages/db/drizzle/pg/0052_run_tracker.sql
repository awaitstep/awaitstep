ALTER TABLE "workflow_run_steps" ADD COLUMN "wait_until" text;--> statement-breakpoint
ALTER TABLE "workflow_run_steps" ADD COLUMN "rev" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "generation" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "instance_at" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "run_rev" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "status_at" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "control_at" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "heard_at" bigint;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "started_at" text;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "ended_at" text;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "ended_by" text;