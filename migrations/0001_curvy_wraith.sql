ALTER TABLE `events` ADD `pre_hide_status` text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_assignments_unique` ON `assignments` (`unit_id`,`user_id`,`role`);