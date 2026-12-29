CREATE TABLE `assistant_models` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`address` text,
	`key` text,
	`key_set_by` text,
	`key_set_at` text,
	`revision` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`key_set_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_assistant_models_provider` ON `assistant_models` (`organization_id`,`provider`,coalesce("address", ''));--> statement-breakpoint
INSERT INTO `assistant_models`("id", "organization_id", "provider", "model", "address", "key", "key_set_by", "key_set_at", "revision", "created_at") SELECT "organization_id", "organization_id", "provider", "model", "address", "key", "key_set_by", "key_set_at", "revision", coalesce("key_set_at", strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) FROM `assistant_settings` WHERE "provider" IS NOT NULL AND "model" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `__new_assistant_settings` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`off` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_assistant_settings`("organization_id", "off") SELECT "organization_id", "off" FROM `assistant_settings`;--> statement-breakpoint
DROP TABLE `assistant_settings`;--> statement-breakpoint
ALTER TABLE `__new_assistant_settings` RENAME TO `assistant_settings`;