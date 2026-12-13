CREATE TABLE `user` (`id` text PRIMARY KEY NOT NULL);
--> statement-breakpoint
CREATE TABLE `runs` (`id` text PRIMARY KEY NOT NULL, `user_id` text REFERENCES `user`(`id`) ON DELETE set null);
