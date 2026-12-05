ALTER TABLE `workflow_run_steps` ADD `wait_until` text;--> statement-breakpoint
ALTER TABLE `workflow_run_steps` ADD `rev` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `generation` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `instance_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `run_rev` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `status_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `control_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `heard_at` integer;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `started_at` text;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `ended_at` text;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `ended_by` text;