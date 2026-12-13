CREATE TABLE "workflow_calls" (
	"caller_workflow_id" text NOT NULL,
	"target_workflow_id" text NOT NULL,
	CONSTRAINT "workflow_calls_caller_workflow_id_target_workflow_id_pk" PRIMARY KEY("caller_workflow_id","target_workflow_id")
);
--> statement-breakpoint
ALTER TABLE "workflow_calls" ADD CONSTRAINT "workflow_calls_caller_workflow_id_workflows_id_fk" FOREIGN KEY ("caller_workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_calls" ADD CONSTRAINT "workflow_calls_target_workflow_id_workflows_id_fk" FOREIGN KEY ("target_workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_workflow_calls_target" ON "workflow_calls" USING btree ("target_workflow_id");