DROP INDEX "idx_connections_facts_missing";--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "account_id" text;--> statement-breakpoint
CREATE INDEX "idx_connections_facts_missing" ON "connections" USING btree ("id") WHERE "connections"."auth_kind" is null or "connections"."account_id" is null;