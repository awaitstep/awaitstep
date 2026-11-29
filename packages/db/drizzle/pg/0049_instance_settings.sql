CREATE TABLE "instance_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"signups" text DEFAULT 'open' NOT NULL,
	"allowed_domains" text DEFAULT '[]' NOT NULL,
	"org_creation" text DEFAULT 'anyone' NOT NULL,
	"require_second_step" boolean DEFAULT false NOT NULL,
	"disabled_features" text DEFAULT '[]' NOT NULL,
	"setup_at" timestamp,
	"updated_at" timestamp,
	"updated_by" text
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "instance_owner" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- The one settings row; every rule starts at its open default.
INSERT INTO "instance_settings" ("id") VALUES ('instance');
--> statement-breakpoint
-- /instance is a page now: an organization that took the slug is renamed.
UPDATE "organization" SET "slug" = CASE
  WHEN EXISTS (SELECT 1 FROM "organization" AS taken WHERE taken."slug" = 'instance-org')
    THEN 'instance-' || substr(md5("organization"."id"), 1, 8)
  ELSE 'instance-org'
END
WHERE "slug" = 'instance';
