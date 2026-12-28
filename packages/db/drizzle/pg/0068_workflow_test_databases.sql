CREATE TABLE "workflow_test_databases" (
	"workflow_id" text NOT NULL,
	"binding" text NOT NULL,
	"connection" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" text,
	CONSTRAINT "workflow_test_databases_workflow_id_binding_pk" PRIMARY KEY("workflow_id","binding")
);
--> statement-breakpoint
ALTER TABLE "workflow_test_databases" ADD CONSTRAINT "workflow_test_databases_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;