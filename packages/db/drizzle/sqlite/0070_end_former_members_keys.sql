-- Someone's keys and agent apps now end when they leave an organization. Those of
-- people who left before that were only refused while they were gone, and would
-- have worked again on their return: end them too.
UPDATE `api_keys` SET `revoked_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `revoked_at` IS NULL AND NOT EXISTS (
  SELECT 1 FROM `member` `m`
  WHERE `m`.`userId` = `api_keys`.`created_by` AND `m`.`organizationId` = `api_keys`.`organization_id`
);
