-- A self-hosted install's own tables (Instance settings), on their own track:
-- a hosted service that applies only the core migrations never has them.
-- IF NOT EXISTS: a database made from an earlier build of this branch has
-- some of them from the core track already.
CREATE TABLE IF NOT EXISTS "instance_owner_invites" (
	"email" text PRIMARY KEY NOT NULL,
	"invited_by" text,
	"created_at" timestamp NOT NULL,
	"expires_at" timestamp NOT NULL,
	CONSTRAINT "instance_owner_invites_invited_by_user_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "instance_owners" (
	"user_id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp NOT NULL,
	CONSTRAINT "instance_owners_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "instance_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"signups" text DEFAULT 'open' NOT NULL,
	"allowed_domains" text DEFAULT '[]' NOT NULL,
	"org_creation" text DEFAULT 'anyone' NOT NULL,
	"require_second_step" boolean DEFAULT false NOT NULL,
	"disabled_features" text DEFAULT '[]' NOT NULL,
	"audit_log" boolean DEFAULT true NOT NULL,
	"registry_url" text,
	"setup_at" timestamp,
	"updated_at" timestamp,
	"updated_by" text
);
--> statement-breakpoint
-- The one settings row; every rule starts at its open default.
INSERT INTO "instance_settings" ("id") VALUES ('instance') ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Owners used to be a column on "user": they move here and the column goes.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user' AND column_name = 'instance_owner'
  ) THEN
    INSERT INTO "instance_owners" ("user_id", "created_at")
      SELECT "id", now() FROM "user" WHERE "instance_owner"
      ON CONFLICT DO NOTHING;
    ALTER TABLE "user" DROP COLUMN "instance_owner";
  END IF;
END $$;
