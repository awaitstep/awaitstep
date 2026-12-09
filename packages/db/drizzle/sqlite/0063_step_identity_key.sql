-- A step's key becomes its place in its run, and `id` loses its index: every step paid a written row for
-- each of the two (D1 bills a row for the table and one for each index). No table refers to a step, so
-- dropping the old table deletes nothing else, with foreign keys on (as D1 runs this) or off.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_workflow_run_steps` (
	`id` text NOT NULL,
	`run_id` text NOT NULL,
	`node_id` text,
	`step_name` text NOT NULL,
	`kind` text NOT NULL,
	`step_index` integer DEFAULT 1 NOT NULL,
	`status` text NOT NULL,
	`attempt_count` integer DEFAULT 1 NOT NULL,
	`error` text,
	`started_at` text,
	`ended_at` text,
	`output` text,
	`output_truncated` integer DEFAULT 0 NOT NULL,
	`attempts` text,
	`wait_until` text,
	`rev` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`run_id`, `step_name`, `kind`, `step_index`),
	FOREIGN KEY (`run_id`) REFERENCES `workflow_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_workflow_run_steps`("id", "run_id", "node_id", "step_name", "kind", "step_index", "status", "attempt_count", "error", "started_at", "ended_at", "output", "output_truncated", "attempts", "wait_until", "rev", "created_at", "updated_at") SELECT "id", "run_id", "node_id", "step_name", "kind", "step_index", "status", "attempt_count", "error", "started_at", "ended_at", "output", "output_truncated", "attempts", "wait_until", "rev", "created_at", "updated_at" FROM `workflow_run_steps`;--> statement-breakpoint
DROP TABLE `workflow_run_steps`;--> statement-breakpoint
ALTER TABLE `__new_workflow_run_steps` RENAME TO `workflow_run_steps`;--> statement-breakpoint
PRAGMA foreign_keys=ON;