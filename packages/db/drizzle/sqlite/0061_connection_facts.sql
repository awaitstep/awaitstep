ALTER TABLE `connections` ADD `account_suffix` text;--> statement-breakpoint
ALTER TABLE `connections` ADD `auth_kind` text;--> statement-breakpoint
ALTER TABLE `connections` ADD `can_deploy` integer DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_connections_facts_missing` ON `connections` (`id`) WHERE "connections"."auth_kind" is null;