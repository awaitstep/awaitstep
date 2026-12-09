ALTER TABLE "connections" ADD COLUMN "account_suffix" text;--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "auth_kind" text;--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "can_deploy" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_connections_facts_missing" ON "connections" USING btree ("id") WHERE "connections"."auth_kind" is null;