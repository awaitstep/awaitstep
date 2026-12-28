CREATE TABLE "assistant_actions" (
	"id" text PRIMARY KEY NOT NULL,
	"turn_id" text NOT NULL,
	"kind" text NOT NULL,
	"workflow_id" text NOT NULL,
	"input" text NOT NULL,
	"facts" text NOT NULL,
	"stamp" text NOT NULL,
	"status" text NOT NULL,
	"result" text,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp NOT NULL,
	"pressed_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "assistant_chats" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"workflow_id" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_rounds" (
	"turn_id" text NOT NULL,
	"seq" integer NOT NULL,
	"content" text NOT NULL,
	"native_for" text,
	"native" text,
	"shown" text NOT NULL,
	CONSTRAINT "assistant_rounds_turn_id_seq_pk" PRIMARY KEY("turn_id","seq")
);
--> statement-breakpoint
CREATE TABLE "assistant_settings" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"off" boolean DEFAULT false NOT NULL,
	"provider" text,
	"model" text,
	"address" text,
	"key" text,
	"key_set_by" text,
	"key_set_at" timestamp,
	"revision" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_turns" (
	"id" text PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"seq" integer NOT NULL,
	"text" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"place" text NOT NULL,
	"heard_at" timestamp NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_undo" (
	"id" text PRIMARY KEY NOT NULL,
	"turn_id" text NOT NULL,
	"workflow_id" text NOT NULL,
	"state" text NOT NULL,
	"content" text NOT NULL,
	"stamp" text NOT NULL,
	"claim" text
);
--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."assistant_turns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_chats" ADD CONSTRAINT "assistant_chats_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_chats" ADD CONSTRAINT "assistant_chats_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_chats" ADD CONSTRAINT "assistant_chats_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_rounds" ADD CONSTRAINT "assistant_rounds_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."assistant_turns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_key_set_by_user_id_fk" FOREIGN KEY ("key_set_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_chat_id_assistant_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."assistant_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_undo" ADD CONSTRAINT "assistant_undo_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."assistant_turns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_undo" ADD CONSTRAINT "assistant_undo_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_assistant_actions_turn" ON "assistant_actions" USING btree ("turn_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_assistant_chats_person" ON "assistant_chats" USING btree ("organization_id","user_id","updated_at");--> statement-breakpoint
CREATE INDEX "idx_assistant_chats_user" ON "assistant_chats" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_assistant_chats_workflow" ON "assistant_chats" USING btree ("workflow_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_assistant_turns_seq" ON "assistant_turns" USING btree ("chat_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_assistant_turns_running" ON "assistant_turns" USING btree ("chat_id") WHERE status = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_assistant_undo_turn" ON "assistant_undo" USING btree ("turn_id","workflow_id");--> statement-breakpoint
CREATE INDEX "idx_assistant_undo_workflow" ON "assistant_undo" USING btree ("workflow_id");