ALTER TABLE `user` ADD `onboardedAt` text;--> statement-breakpoint
-- Accounts that exist already never see the first-run screens.
UPDATE `user` SET `onboardedAt` = `createdAt`;
--> statement-breakpoint
-- /welcome is a page now: an organization that took the slug is renamed.
UPDATE `organization` SET `slug` = CASE
  WHEN EXISTS (SELECT 1 FROM `organization` AS taken WHERE taken.`slug` = 'welcome-org')
    THEN 'welcome-' || lower(hex(randomblob(4)))
  ELSE 'welcome-org'
END
WHERE `slug` = 'welcome';
