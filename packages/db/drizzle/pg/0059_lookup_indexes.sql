CREATE INDEX "idx_deployments_connection_status" ON "deployments" USING btree ("connection_id","status","created_at");--> statement-breakpoint
CREATE INDEX "idx_deployments_version" ON "deployments" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "idx_invitation_email_lower" ON "invitation" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "idx_test_sessions_version" ON "test_sessions" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "idx_workflow_runs_version" ON "workflow_runs" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "idx_workflow_runs_connection" ON "workflow_runs" USING btree ("connection_id");