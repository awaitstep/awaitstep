ALTER TABLE "notification_rule_versions" ADD COLUMN "off" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- An alert that was stopped stays stopped: only one nobody touched follows a shared default.
UPDATE "notification_rule_versions" SET "off" = true WHERE NOT EXISTS (SELECT 1 FROM "notification_rules" WHERE "notification_rules"."organization_id" = "notification_rule_versions"."organization_id" AND "notification_rules"."kind" = "notification_rule_versions"."kind");
