DROP INDEX `idx_api_keys_key_hash`;--> statement-breakpoint
DROP INDEX `idx_deployment_configs_workflow_id`;--> statement-breakpoint
CREATE INDEX `idx_deployment_configs_connection` ON `deployment_configs` (`connection_id`);--> statement-breakpoint
DROP INDEX `idx_deployments_workflow_id`;--> statement-breakpoint
CREATE INDEX `idx_deployments_workflow_created` ON `deployments` (`workflow_id`,`created_at`);--> statement-breakpoint
DROP INDEX `idx_installed_nodes_org_id`;--> statement-breakpoint
DROP INDEX `idx_library_items_project`;--> statement-breakpoint
CREATE INDEX `idx_library_items_workspace` ON `library_items` (`workspace_id`);--> statement-breakpoint
DROP INDEX `idx_member_org_id`;--> statement-breakpoint
DROP INDEX `idx_projects_org_id`;--> statement-breakpoint
DROP INDEX `idx_session_token`;--> statement-breakpoint
DROP INDEX `idx_test_sessions_workflow_id`;--> statement-breakpoint
DROP INDEX `idx_user_email`;--> statement-breakpoint
DROP INDEX `idx_workflow_files_workflow_id`;--> statement-breakpoint
DROP INDEX `idx_workflow_run_steps_run_id`;--> statement-breakpoint
DROP INDEX `idx_workflow_runs_connection`;--> statement-breakpoint
DROP INDEX `uq_workflow_runs_instance`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_workflow_runs_instance` ON `workflow_runs` (`connection_id`,`workflow_id`,`instance_id`);--> statement-breakpoint
DROP INDEX `idx_workflow_versions_workflow_id`;--> statement-breakpoint
DROP INDEX `idx_workspaces_project_id`;--> statement-breakpoint
CREATE INDEX `idx_invitation_inviter` ON `invitation` (`inviterId`);--> statement-breakpoint
CREATE INDEX `idx_invitation_places_project` ON `invitation_places` (`project_id`);--> statement-breakpoint
CREATE INDEX `idx_invitation_places_workspace` ON `invitation_places` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `idx_run_report_keys_connection` ON `run_report_keys` (`connection_id`);