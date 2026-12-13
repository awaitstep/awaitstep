CREATE TABLE `workflow_calls` (
	`caller_workflow_id` text NOT NULL,
	`target_workflow_id` text NOT NULL,
	PRIMARY KEY(`caller_workflow_id`, `target_workflow_id`),
	FOREIGN KEY (`caller_workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_workflow_calls_target` ON `workflow_calls` (`target_workflow_id`);