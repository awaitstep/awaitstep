CREATE TABLE `instance_owners` (`user_id` text PRIMARY KEY NOT NULL REFERENCES `user`(`id`) ON DELETE cascade);
