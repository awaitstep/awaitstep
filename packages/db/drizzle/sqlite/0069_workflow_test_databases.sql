CREATE TABLE `workflow_test_databases` (
	`workflow_id` text NOT NULL,
	`binding` text NOT NULL,
	`connection` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text,
	PRIMARY KEY(`workflow_id`, `binding`),
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade
);
