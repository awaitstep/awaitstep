CREATE TABLE `instance_assistant` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`address` text,
	`key` text,
	`key_set_by` text,
	`key_set_at` text NOT NULL,
	`revision` text NOT NULL,
	FOREIGN KEY (`key_set_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
