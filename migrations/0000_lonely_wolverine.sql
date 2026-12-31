CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `app_rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`window_start` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rate_limit` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text,
	`count` integer,
	`last_request` integer
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer,
	`updated_at` integer
);
--> statement-breakpoint
CREATE TABLE `assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`title` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_assignments_user` ON `assignments` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_assignments_unit` ON `assignments` (`unit_id`);--> statement-breakpoint
CREATE TABLE `invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`title` text,
	`token` text NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_token_unique` ON `invitations` (`token`);--> statement-breakpoint
CREATE INDEX `idx_invitations_email` ON `invitations` (`email`);--> statement-breakpoint
CREATE TABLE `profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`full_name` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`district_id` text DEFAULT '' NOT NULL,
	`church_id` text,
	`church_other` text,
	`adult_confirmed` integer DEFAULT false NOT NULL,
	`consent_version` text DEFAULT '' NOT NULL,
	`consented_at` integer DEFAULT 0 NOT NULL,
	`alerts_seen_at` integer DEFAULT 0 NOT NULL,
	`pref_reminders` integer DEFAULT true NOT NULL,
	`pref_new_events` integer DEFAULT true NOT NULL,
	`pref_changes` integer DEFAULT true NOT NULL,
	`pref_payments` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `units` (
	`id` text PRIMARY KEY NOT NULL,
	`level` text NOT NULL,
	`name` text NOT NULL,
	`parent_id` text,
	`bank_name` text,
	`account_name` text,
	`account_number` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_units_parent` ON `units` (`parent_id`);--> statement-breakpoint
CREATE INDEX `idx_units_level` ON `units` (`level`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`colour` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `event_families` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`slug` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_families_code_unique` ON `event_families` (`code`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`title` text NOT NULL,
	`category_id` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`all_day` integer DEFAULT false NOT NULL,
	`timezone` text DEFAULT 'Africa/Lagos' NOT NULL,
	`online_only` integer DEFAULT false NOT NULL,
	`venue` text DEFAULT '' NOT NULL,
	`street` text DEFAULT '' NOT NULL,
	`town` text DEFAULT '' NOT NULL,
	`state` text DEFAULT 'FCT' NOT NULL,
	`online_link` text DEFAULT '' NOT NULL,
	`contact_name` text NOT NULL,
	`contact_phone` text NOT NULL,
	`flyer_key` text,
	`recurrence_json` text,
	`series_end_date` text,
	`prev_event_id` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`hidden_reason` text,
	`cancelled_reason` text,
	`reminders_json` text DEFAULT '["1d","1h"]' NOT NULL,
	`notify_members` integer DEFAULT true NOT NULL,
	`notified_at` integer,
	`reg_enabled` integer DEFAULT false NOT NULL,
	`reg_eligibility` text DEFAULT 'public' NOT NULL,
	`reg_capacity` integer,
	`reg_opens_at` integer,
	`reg_closes_at` integer,
	`reg_series_opens_days` integer DEFAULT 7 NOT NULL,
	`reg_fee_kobo` integer DEFAULT 0 NOT NULL,
	`reg_hold_hours` integer,
	`reg_group_enabled` integer DEFAULT true NOT NULL,
	`reg_group_max_size` integer DEFAULT 30 NOT NULL,
	`bank_name` text,
	`bank_account_name` text,
	`bank_account_number` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `event_families`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_events_unit_status_start` ON `events` (`unit_id`,`status`,`start_at`);--> statement-breakpoint
CREATE INDEX `idx_events_family` ON `events` (`family_id`);--> statement-breakpoint
CREATE INDEX `idx_events_status_end` ON `events` (`status`,`end_at`);--> statement-breakpoint
CREATE TABLE `exceptions` (
	`event_id` text NOT NULL,
	`occurrence_key` text NOT NULL,
	`cancelled` integer DEFAULT false NOT NULL,
	`reason` text,
	`start_at` integer,
	`end_at` integer,
	`all_day` integer,
	`venue` text,
	`town` text,
	`street` text,
	`state` text,
	`online_only` integer,
	`online_link` text,
	`title` text,
	`description` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`event_id`, `occurrence_key`),
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `attendees` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`number` text NOT NULL,
	`name` text NOT NULL,
	`normalised_name` text NOT NULL,
	`gender` text NOT NULL,
	`age_group` text NOT NULL,
	`under_18` integer DEFAULT false NOT NULL,
	`phone` text,
	`guardian_name` text,
	`guardian_phone` text,
	`guardian_consented_at` integer,
	`cancelled_at` integer,
	`anonymised_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendees_number_unique` ON `attendees` (`number`);--> statement-breakpoint
CREATE INDEX `idx_attendees_submission` ON `attendees` (`submission_id`);--> statement-breakpoint
CREATE INDEX `idx_attendees_norm_name` ON `attendees` (`normalised_name`);--> statement-breakpoint
CREATE TABLE `submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`occurrence_key` text NOT NULL,
	`user_id` text,
	`idempotency_key` text NOT NULL,
	`payment_ref` text NOT NULL,
	`is_group` integer DEFAULT false NOT NULL,
	`email` text,
	`phone` text,
	`church_label` text,
	`status` text NOT NULL,
	`previous_status` text,
	`fee_kobo` integer DEFAULT 0 NOT NULL,
	`total_due_kobo` integer DEFAULT 0 NOT NULL,
	`hold_expires_at` integer,
	`hold_reminded_at` integer,
	`sender_name` text,
	`tx_ref` text,
	`receipt_key` text,
	`receipt_content_type` text,
	`reason_or_note` text,
	`refund_to_arrange` integer DEFAULT false NOT NULL,
	`consent_version` text NOT NULL,
	`consented_at` integer NOT NULL,
	`group_consent_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `submissions_idempotency_key_unique` ON `submissions` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `submissions_payment_ref_unique` ON `submissions` (`payment_ref`);--> statement-breakpoint
CREATE INDEX `idx_submissions_event_occ_status` ON `submissions` (`event_id`,`occurrence_key`,`status`);--> statement-breakpoint
CREATE INDEX `idx_submissions_user` ON `submissions` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_submissions_email` ON `submissions` (`email`);--> statement-breakpoint
CREATE INDEX `idx_submissions_txref` ON `submissions` (`tx_ref`);--> statement-breakpoint
CREATE TABLE `email_queue` (
	`id` text PRIMARY KEY NOT NULL,
	`dedupe_key` text NOT NULL,
	`priority` text NOT NULL,
	`to_email` text NOT NULL,
	`subject` text NOT NULL,
	`html_body` text NOT NULL,
	`text_body` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`expires_at` integer NOT NULL,
	`sent_at` integer,
	`dropped_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_queue_dedupe_key_unique` ON `email_queue` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `idx_email_queue_pending` ON `email_queue` (`sent_at`,`dropped_at`,`priority`);--> statement-breakpoint
CREATE TABLE `follows` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`user_id` text,
	`device_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `event_families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_follows_family` ON `follows` (`family_id`);--> statement-breakpoint
CREATE INDEX `idx_follows_user` ON `follows` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_follows_device` ON `follows` (`device_id`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`dedupe_key` text NOT NULL,
	`type` text NOT NULL,
	`payload_json` text NOT NULL,
	`run_at` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`done_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_dedupe_key_unique` ON `jobs` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `idx_jobs_due` ON `jobs` (`done_at`,`run_at`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`audience_type` text NOT NULL,
	`audience_id` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`link` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_notifications_audience` ON `notifications` (`audience_type`,`audience_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`user_id` text,
	`device_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_unique` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `idx_push_user` ON `push_subscriptions` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_push_device` ON `push_subscriptions` (`device_id`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_user_id` text,
	`actor_label` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`details` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audit_created` ON `audit_log` (`created_at`);--> statement-breakpoint
CREATE TABLE `stored_files` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`content_type` text NOT NULL,
	`delete_after` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_files_delete_after` ON `stored_files` (`delete_after`);--> statement-breakpoint
CREATE TABLE `usage_counters` (
	`day` text NOT NULL,
	`counter` text NOT NULL,
	`value` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`day`, `counter`)
);
