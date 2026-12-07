-- One deploy of a workflow at a time. A database that already let two run
-- side by side has more than one in-flight row for a workflow: the newest is
-- kept as the running deploy, and the others are settled as interrupted, so
-- the unique index below can be created.
UPDATE "deployments"
SET "status" = 'failed',
    "error" = CASE WHEN "status" = 'uploading'
      THEN 'Interrupted during the upload — part of it may have reached the account. Check it before deploying again.'
      ELSE 'Interrupted — the server stopped during this deploy.' END
WHERE "id" IN (
  SELECT "id" FROM (
    SELECT "id", row_number() OVER (PARTITION BY "workflow_id" ORDER BY ("started_at" IS NULL) ASC, "started_at" DESC, "id" DESC) AS rn
    FROM "deployments"
    WHERE "status" in ('deploying', 'uploading', 'cancelling')
  ) ranked WHERE rn > 1
);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_deployments_workflow_in_flight" ON "deployments" USING btree ("workflow_id") WHERE status in ('deploying', 'uploading', 'cancelling');
