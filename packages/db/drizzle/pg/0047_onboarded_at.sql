ALTER TABLE "user" ADD COLUMN "onboarded_at" timestamp;--> statement-breakpoint
-- Accounts that exist already never see the first-run screens.
UPDATE "user" SET "onboarded_at" = "created_at";
--> statement-breakpoint
-- /welcome is a page now: an organization that took the slug is renamed.
UPDATE "organization" SET "slug" = CASE
  WHEN EXISTS (SELECT 1 FROM "organization" AS taken WHERE taken."slug" = 'welcome-org')
    THEN 'welcome-' || substr(md5("organization"."id"), 1, 8)
  ELSE 'welcome-org'
END
WHERE "slug" = 'welcome';
