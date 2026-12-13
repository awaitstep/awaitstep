CREATE TABLE `__new_user` (`id` text PRIMARY KEY NOT NULL, `name` text);
--> statement-breakpoint
INSERT INTO `__new_user` ("id") SELECT "id" FROM `user`;
--> statement-breakpoint
DROP TABLE `user`;
--> statement-breakpoint
ALTER TABLE `__new_user` RENAME TO `user`;
