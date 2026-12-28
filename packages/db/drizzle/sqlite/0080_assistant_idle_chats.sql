ALTER TABLE `assistant_chats` ADD `trimmed` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_assistant_chats_idle` ON `assistant_chats` (`updated_at`) WHERE trimmed = 0;