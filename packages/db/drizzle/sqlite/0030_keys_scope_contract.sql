-- Child keys' parents, and the keys' project and workspace rows, are kept
-- aside and restored after the rename: D1 runs this with foreign keys on, so
-- the DROP below would cascade-delete every key whose parent_key_id points
-- into the old table, and every api_key_projects / api_key_workspaces row.
CREATE TABLE `__scope_backfill` (`key_id` text, `project_id` text, `workspace_id` text);--> statement-breakpoint
INSERT INTO `__scope_backfill` ("key_id", "project_id", "workspace_id") SELECT "id", "project_id", "workspace_id" FROM `api_keys`;--> statement-breakpoint
CREATE TABLE `__key_parents` (`id` text, `parent_key_id` text);--> statement-breakpoint
INSERT INTO `__key_parents` ("id", "parent_key_id") SELECT "id", "parent_key_id" FROM `api_keys` WHERE "parent_key_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `__kept_key_projects` AS SELECT "key_id", "project_id", "revoked_at" FROM `api_key_projects`;--> statement-breakpoint
CREATE TABLE `__kept_key_workspaces` AS SELECT "key_id", "workspace_id", "revoked_at" FROM `api_key_workspaces`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`level` text NOT NULL,
	`parent_key_id` text,
	`created_by` text NOT NULL,
	`name` text NOT NULL,
	`key_hash` text NOT NULL,
	`key_prefix` text NOT NULL,
	`key_suffix` text,
	`scopes` text NOT NULL,
	`permissions` text DEFAULT '{}' NOT NULL,
	`expires_at` text,
	`last_used_at` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_api_keys`("id", "organization_id", "level", "parent_key_id", "created_by", "name", "key_hash", "key_prefix", "key_suffix", "scopes", "permissions", "expires_at", "last_used_at", "revoked_at", "created_at") SELECT "id", "organization_id", "level", NULL, "created_by", "name", "key_hash", "key_prefix", "key_suffix", "scopes", "permissions", "expires_at", "last_used_at", "revoked_at", "created_at" FROM `api_keys`;--> statement-breakpoint
DROP TABLE `api_keys`;--> statement-breakpoint
ALTER TABLE `__new_api_keys` RENAME TO `api_keys`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
UPDATE `api_keys` SET "parent_key_id" = (SELECT `__key_parents`."parent_key_id" FROM `__key_parents` WHERE `__key_parents`."id" = `api_keys`."id") WHERE "id" IN (SELECT "id" FROM `__key_parents`);--> statement-breakpoint
DROP TABLE `__key_parents`;--> statement-breakpoint
INSERT OR IGNORE INTO `api_key_projects` ("key_id", "project_id", "revoked_at") SELECT "key_id", "project_id", "revoked_at" FROM `__kept_key_projects`;--> statement-breakpoint
INSERT OR IGNORE INTO `api_key_workspaces` ("key_id", "workspace_id", "revoked_at") SELECT "key_id", "workspace_id", "revoked_at" FROM `__kept_key_workspaces`;--> statement-breakpoint
DROP TABLE `__kept_key_projects`;--> statement-breakpoint
DROP TABLE `__kept_key_workspaces`;--> statement-breakpoint
CREATE UNIQUE INDEX `api_keys_key_hash_unique` ON `api_keys` (`key_hash`);--> statement-breakpoint
CREATE INDEX `idx_api_keys_organization_id` ON `api_keys` (`organization_id`);--> statement-breakpoint
CREATE INDEX `idx_api_keys_parent_key_id` ON `api_keys` (`parent_key_id`);--> statement-breakpoint
CREATE INDEX `idx_api_keys_key_hash` ON `api_keys` (`key_hash`);--> statement-breakpoint
INSERT OR IGNORE INTO `api_key_projects` ("key_id", "project_id", "revoked_at") SELECT "key_id", "project_id", NULL FROM `__scope_backfill` WHERE "project_id" IS NOT NULL AND "workspace_id" IS NULL;--> statement-breakpoint
INSERT OR IGNORE INTO `api_key_workspaces` ("key_id", "workspace_id", "revoked_at") SELECT "key_id", "workspace_id", NULL FROM `__scope_backfill` WHERE "workspace_id" IS NOT NULL;--> statement-breakpoint
DROP TABLE `__scope_backfill`;