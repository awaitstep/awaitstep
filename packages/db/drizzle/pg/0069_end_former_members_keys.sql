-- Someone's keys and agent apps now end when they leave an organization. Those of
-- people who left before that were only refused while they were gone, and would
-- have worked again on their return: end them too.
UPDATE "api_keys" SET "revoked_at" = now() AT TIME ZONE 'utc'
WHERE "revoked_at" IS NULL AND NOT EXISTS (
  SELECT 1 FROM "member" "m"
  WHERE "m"."user_id" = "api_keys"."created_by" AND "m"."organization_id" = "api_keys"."organization_id"
);
