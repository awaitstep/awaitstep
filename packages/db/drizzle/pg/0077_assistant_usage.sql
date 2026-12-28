CREATE TABLE "assistant_usage" (
	"organization_id" text NOT NULL,
	"day" text NOT NULL,
	"connection_id" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"workflow_id" text NOT NULL,
	"name" text NOT NULL,
	"input_tokens" bigint,
	"cached_tokens" bigint,
	"cache_write_tokens" bigint,
	"output_tokens" bigint,
	CONSTRAINT "pk_assistant_usage" PRIMARY KEY("organization_id","day","connection_id","provider","model","workflow_id")
);
--> statement-breakpoint
ALTER TABLE "assistant_chats" ADD COLUMN "input_tokens" bigint;--> statement-breakpoint
ALTER TABLE "assistant_chats" ADD COLUMN "cached_tokens" bigint;--> statement-breakpoint
ALTER TABLE "assistant_chats" ADD COLUMN "cache_write_tokens" bigint;--> statement-breakpoint
ALTER TABLE "assistant_chats" ADD COLUMN "output_tokens" bigint;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_assistant_usage_day" ON "assistant_usage" USING btree ("day");