ALTER TABLE `instance_assistant` RENAME COLUMN `model` TO `models`;--> statement-breakpoint
UPDATE `instance_assistant` SET `models` = json_array(`models`);