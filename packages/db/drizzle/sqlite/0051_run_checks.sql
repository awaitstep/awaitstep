CREATE TABLE `run_report_keys` (
	`workflow_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`key` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`workflow_id`, `connection_id`),
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `reported` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `check_at` text;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `check_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_workflow_runs_checked` ON `workflow_runs` (`workflow_id`) WHERE check_at is not null;--> statement-breakpoint
CREATE INDEX `idx_workflow_runs_check` ON `workflow_runs` (`check_at`) WHERE check_at is not null and status not in ('complete', 'errored', 'terminated');--> statement-breakpoint
UPDATE `workflow_runs` SET `check_at` = `created_at` WHERE `status` NOT IN ('complete', 'errored', 'terminated');