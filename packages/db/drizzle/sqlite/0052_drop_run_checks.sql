DROP INDEX `idx_workflow_runs_check`;--> statement-breakpoint
DROP INDEX `idx_workflow_runs_checked`;--> statement-breakpoint
ALTER TABLE `workflow_runs` DROP COLUMN `check_at`;--> statement-breakpoint
ALTER TABLE `workflow_runs` DROP COLUMN `check_attempts`;--> statement-breakpoint
UPDATE `workflow_runs` SET `reported` = 1 WHERE `reported` > 1;