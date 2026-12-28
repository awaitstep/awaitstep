CREATE TABLE `assistant_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`turn_id` text NOT NULL,
	`kind` text NOT NULL,
	`workflow_id` text NOT NULL,
	`input` text NOT NULL,
	`facts` text NOT NULL,
	`stamp` text NOT NULL,
	`status` text NOT NULL,
	`result` text,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`pressed_at` text,
	FOREIGN KEY (`turn_id`) REFERENCES `assistant_turns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_assistant_actions_turn` ON `assistant_actions` (`turn_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `assistant_chats` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`workflow_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_assistant_chats_person` ON `assistant_chats` (`organization_id`,`user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_assistant_chats_user` ON `assistant_chats` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_assistant_chats_workflow` ON `assistant_chats` (`workflow_id`);--> statement-breakpoint
CREATE TABLE `assistant_rounds` (
	`turn_id` text NOT NULL,
	`seq` integer NOT NULL,
	`content` text NOT NULL,
	`native_for` text,
	`native` text,
	`shown` text NOT NULL,
	PRIMARY KEY(`turn_id`, `seq`),
	FOREIGN KEY (`turn_id`) REFERENCES `assistant_turns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `assistant_settings` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`off` integer DEFAULT false NOT NULL,
	`provider` text,
	`model` text,
	`address` text,
	`key` text,
	`key_set_by` text,
	`key_set_at` text,
	`revision` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`key_set_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `assistant_turns` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`seq` integer NOT NULL,
	`text` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`place` text NOT NULL,
	`heard_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `assistant_chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_assistant_turns_seq` ON `assistant_turns` (`chat_id`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_assistant_turns_running` ON `assistant_turns` (`chat_id`) WHERE status = 'running';--> statement-breakpoint
CREATE TABLE `assistant_undo` (
	`id` text PRIMARY KEY NOT NULL,
	`turn_id` text NOT NULL,
	`workflow_id` text NOT NULL,
	`state` text NOT NULL,
	`content` text NOT NULL,
	`stamp` text NOT NULL,
	`claim` text,
	FOREIGN KEY (`turn_id`) REFERENCES `assistant_turns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_assistant_undo_turn` ON `assistant_undo` (`turn_id`,`workflow_id`);--> statement-breakpoint
CREATE INDEX `idx_assistant_undo_workflow` ON `assistant_undo` (`workflow_id`);