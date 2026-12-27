CREATE TABLE `instance_notification_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`target` text NOT NULL,
	`config` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`last_status` text,
	`last_error` text,
	`last_sent_at` text,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `instance_notification_deliveries` (
	`message_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`position` integer NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_at` text,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`message_id`, `channel_id`),
	FOREIGN KEY (`channel_id`) REFERENCES `instance_notification_channels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_instance_notification_deliveries_due` ON `instance_notification_deliveries` (`next_at`) WHERE next_at is not null;--> statement-breakpoint
CREATE INDEX `idx_instance_notification_deliveries_channel` ON `instance_notification_deliveries` (`channel_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `instance_notification_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text,
	`kind` text NOT NULL,
	`group_key` text NOT NULL,
	`facts` text NOT NULL,
	`created_at` text NOT NULL,
	`deadline` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_instance_notification_messages_group` ON `instance_notification_messages` (`organization_id`,`group_key`);--> statement-breakpoint
CREATE INDEX `idx_instance_notification_messages_created` ON `instance_notification_messages` (`created_at`);--> statement-breakpoint
CREATE TABLE `instance_notification_rule_versions` (
	`kind` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `instance_notification_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`position` integer NOT NULL,
	`channel_id` text NOT NULL,
	FOREIGN KEY (`channel_id`) REFERENCES `instance_notification_channels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_instance_notification_rules_channel` ON `instance_notification_rules` (`kind`,`channel_id`);--> statement-breakpoint
CREATE INDEX `idx_instance_notification_rules_channel` ON `instance_notification_rules` (`channel_id`);