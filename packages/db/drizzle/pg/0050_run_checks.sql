CREATE TABLE "run_report_keys" (
	"workflow_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp NOT NULL,
	CONSTRAINT "run_report_keys_workflow_id_connection_id_pk" PRIMARY KEY("workflow_id","connection_id")
);
--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "reported" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "check_at" timestamp;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "check_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_report_keys" ADD CONSTRAINT "run_report_keys_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_report_keys" ADD CONSTRAINT "run_report_keys_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_workflow_runs_checked" ON "workflow_runs" USING btree ("workflow_id") WHERE check_at is not null;--> statement-breakpoint
CREATE INDEX "idx_workflow_runs_check" ON "workflow_runs" USING btree ("check_at") WHERE check_at is not null and status not in ('complete', 'errored', 'terminated');--> statement-breakpoint
UPDATE "workflow_runs" SET "check_at" = "created_at" WHERE "status" NOT IN ('complete', 'errored', 'terminated');