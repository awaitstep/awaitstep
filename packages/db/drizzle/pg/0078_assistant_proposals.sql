CREATE TABLE "assistant_proposals" (
	"workflow_id" text NOT NULL,
	"user_id" text NOT NULL,
	"turn_id" text,
	"content" text NOT NULL,
	"changes" text NOT NULL,
	"revision" text NOT NULL,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "assistant_proposals_workflow_id_user_id_pk" PRIMARY KEY("workflow_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."assistant_turns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_assistant_proposals_user" ON "assistant_proposals" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_assistant_proposals_turn" ON "assistant_proposals" USING btree ("turn_id");