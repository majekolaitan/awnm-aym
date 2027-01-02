DELETE FROM `assignments`
WHERE `rowid` NOT IN (
  SELECT MIN(`rowid`)
  FROM `assignments`
  GROUP BY `unit_id`, `user_id`, `role`
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_assignments_unique` ON `assignments` (`unit_id`, `user_id`, `role`);
