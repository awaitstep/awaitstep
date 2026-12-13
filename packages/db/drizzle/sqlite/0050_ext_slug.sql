-- /ext is a page now (your account's extension pages): an organization that took the slug is renamed.
UPDATE `organization` SET `slug` = CASE
  WHEN EXISTS (SELECT 1 FROM `organization` AS taken WHERE taken.`slug` = 'ext-org')
    THEN 'ext-' || lower(hex(randomblob(4)))
  ELSE 'ext-org'
END
WHERE `slug` = 'ext';
