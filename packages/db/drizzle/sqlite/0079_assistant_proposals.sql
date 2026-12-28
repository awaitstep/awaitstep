CREATE TABLE `assistant_proposals` (
	`workflow_id` text NOT NULL,
	`user_id` text NOT NULL,
	`turn_id` text,
	`content` text NOT NULL,
	`changes` text NOT NULL,
	`revision` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`workflow_id`, `user_id`),
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`turn_id`) REFERENCES `assistant_turns`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_assistant_proposals_user` ON `assistant_proposals` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_assistant_proposals_turn` ON `assistant_proposals` (`turn_id`);