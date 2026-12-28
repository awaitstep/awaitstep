CREATE TABLE `assistant_usage` (
	`organization_id` text NOT NULL,
	`day` text NOT NULL,
	`connection_id` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`workflow_id` text NOT NULL,
	`name` text NOT NULL,
	`input_tokens` integer,
	`cached_tokens` integer,
	`cache_write_tokens` integer,
	`output_tokens` integer,
	PRIMARY KEY(`organization_id`, `day`, `connection_id`, `provider`, `model`, `workflow_id`),
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_assistant_usage_day` ON `assistant_usage` (`day`);--> statement-breakpoint
ALTER TABLE `assistant_chats` ADD `input_tokens` integer;--> statement-breakpoint
ALTER TABLE `assistant_chats` ADD `cached_tokens` integer;--> statement-breakpoint
ALTER TABLE `assistant_chats` ADD `cache_write_tokens` integer;--> statement-breakpoint
ALTER TABLE `assistant_chats` ADD `output_tokens` integer;