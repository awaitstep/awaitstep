CREATE TABLE "instance_assistant" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"address" text,
	"key" text,
	"key_set_by" text,
	"key_set_at" timestamp NOT NULL,
	"revision" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "instance_assistant" ADD CONSTRAINT "instance_assistant_key_set_by_user_id_fk" FOREIGN KEY ("key_set_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;