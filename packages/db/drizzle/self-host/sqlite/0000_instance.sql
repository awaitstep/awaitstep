-- A self-hosted install's own tables (Instance settings), on their own track:
-- a hosted service that applies only the core migrations never has them.
-- IF NOT EXISTS: a database made from an earlier build of this branch has
-- some of them from the core track already.
CREATE TABLE IF NOT EXISTS `instance_owner_invites` (
	`email` text PRIMARY KEY NOT NULL,
	`invited_by` text,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`invited_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `instance_owners` (
	`user_id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `instance_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`signups` text DEFAULT 'open' NOT NULL,
	`allowed_domains` text DEFAULT '[]' NOT NULL,
	`org_creation` text DEFAULT 'anyone' NOT NULL,
	`require_second_step` integer DEFAULT false NOT NULL,
	`disabled_features` text DEFAULT '[]' NOT NULL,
	`audit_log` integer DEFAULT true NOT NULL,
	`registry_url` text,
	`setup_at` text,
	`updated_at` text,
	`updated_by` text
);
--> statement-breakpoint
-- The one settings row; every rule starts at its open default.
INSERT OR IGNORE INTO `instance_settings` (`id`) VALUES ('instance');
