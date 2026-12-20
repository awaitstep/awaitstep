DROP INDEX `idx_connections_facts_missing`;--> statement-breakpoint
ALTER TABLE `connections` ADD `account_id` text;--> statement-breakpoint
CREATE INDEX `idx_connections_facts_missing` ON `connections` (`id`) WHERE "connections"."auth_kind" is null or "connections"."account_id" is null;