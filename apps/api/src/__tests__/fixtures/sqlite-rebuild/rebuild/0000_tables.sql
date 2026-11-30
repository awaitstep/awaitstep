CREATE TABLE `parent` (`id` text PRIMARY KEY NOT NULL);--> statement-breakpoint
CREATE TABLE `child` (`id` text PRIMARY KEY NOT NULL, `parent_id` text NOT NULL, FOREIGN KEY (`parent_id`) REFERENCES `parent`(`id`) ON UPDATE no action ON DELETE cascade);--> statement-breakpoint
INSERT INTO `parent` VALUES ('p');--> statement-breakpoint
INSERT INTO `child` VALUES ('c', 'p');
