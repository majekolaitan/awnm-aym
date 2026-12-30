-- AY Events & Programmes initial schema for Cloudflare D1 (SQLite)

CREATE TABLE IF NOT EXISTS user (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at INTEGER,
  refresh_token_expires_at INTEGER,
  scope TEXT,
  password TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS rate_limit (
  id TEXT PRIMARY KEY NOT NULL,
  key TEXT,
  count INTEGER,
  last_request INTEGER
);

CREATE TABLE IF NOT EXISTS app_rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY NOT NULL,
  level TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT,
  bank_name TEXT,
  account_name TEXT,
  account_number TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_units_parent ON units(parent_id);
CREATE INDEX IF NOT EXISTS idx_units_level ON units(level);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  district_id TEXT NOT NULL DEFAULT '',
  church_id TEXT,
  church_other TEXT,
  adult_confirmed INTEGER NOT NULL DEFAULT 0,
  consent_version TEXT NOT NULL DEFAULT '',
  consented_at INTEGER NOT NULL DEFAULT 0,
  alerts_seen_at INTEGER NOT NULL DEFAULT 0,
  pref_reminders INTEGER NOT NULL DEFAULT 1,
  pref_new_events INTEGER NOT NULL DEFAULT 1,
  pref_changes INTEGER NOT NULL DEFAULT 1,
  pref_payments INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY NOT NULL,
  unit_id TEXT NOT NULL REFERENCES units(id),
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  title TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assignments_user ON assignments(user_id);
CREATE INDEX IF NOT EXISTS idx_assignments_unit ON assignments(unit_id);

CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY NOT NULL,
  unit_id TEXT NOT NULL REFERENCES units(id),
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  title TEXT,
  token TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  accepted_at INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON invitations(email);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  colour TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS event_families (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY NOT NULL,
  family_id TEXT NOT NULL REFERENCES event_families(id),
  unit_id TEXT NOT NULL REFERENCES units(id),
  title TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  description TEXT NOT NULL DEFAULT '',
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0,
  timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  online_only INTEGER NOT NULL DEFAULT 0,
  venue TEXT NOT NULL DEFAULT '',
  street TEXT NOT NULL DEFAULT '',
  town TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'FCT',
  online_link TEXT NOT NULL DEFAULT '',
  contact_name TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  flyer_key TEXT,
  recurrence_json TEXT,
  series_end_date TEXT,
  prev_event_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  hidden_reason TEXT,
  cancelled_reason TEXT,
  reminders_json TEXT NOT NULL DEFAULT '["1d","1h"]',
  notify_members INTEGER NOT NULL DEFAULT 1,
  notified_at INTEGER,
  reg_enabled INTEGER NOT NULL DEFAULT 0,
  reg_eligibility TEXT NOT NULL DEFAULT 'public',
  reg_capacity INTEGER,
  reg_opens_at INTEGER,
  reg_closes_at INTEGER,
  reg_series_opens_days INTEGER NOT NULL DEFAULT 7,
  reg_fee_kobo INTEGER NOT NULL DEFAULT 0,
  reg_hold_hours INTEGER,
  reg_group_enabled INTEGER NOT NULL DEFAULT 1,
  reg_group_max_size INTEGER NOT NULL DEFAULT 30,
  bank_name TEXT,
  bank_account_name TEXT,
  bank_account_number TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_unit_status_start ON events(unit_id, status, start_at);
CREATE INDEX IF NOT EXISTS idx_events_family ON events(family_id);
CREATE INDEX IF NOT EXISTS idx_events_status_end ON events(status, end_at);

CREATE TABLE IF NOT EXISTS exceptions (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  occurrence_key TEXT NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  start_at INTEGER,
  end_at INTEGER,
  all_day INTEGER,
  venue TEXT,
  town TEXT,
  street TEXT,
  state TEXT,
  online_only INTEGER,
  online_link TEXT,
  title TEXT,
  description TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, occurrence_key)
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY NOT NULL,
  event_id TEXT NOT NULL REFERENCES events(id),
  occurrence_key TEXT NOT NULL,
  user_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  payment_ref TEXT NOT NULL UNIQUE,
  is_group INTEGER NOT NULL DEFAULT 0,
  email TEXT,
  phone TEXT,
  church_label TEXT,
  status TEXT NOT NULL,
  previous_status TEXT,
  fee_kobo INTEGER NOT NULL DEFAULT 0,
  total_due_kobo INTEGER NOT NULL DEFAULT 0,
  hold_expires_at INTEGER,
  hold_reminded_at INTEGER,
  sender_name TEXT,
  tx_ref TEXT,
  receipt_key TEXT,
  receipt_content_type TEXT,
  reason_or_note TEXT,
  refund_to_arrange INTEGER NOT NULL DEFAULT 0,
  consent_version TEXT NOT NULL,
  consented_at INTEGER NOT NULL,
  group_consent_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_submissions_event_occ_status ON submissions(event_id, occurrence_key, status);
CREATE INDEX IF NOT EXISTS idx_submissions_user ON submissions(user_id);
CREATE INDEX IF NOT EXISTS idx_submissions_email ON submissions(email);
CREATE INDEX IF NOT EXISTS idx_submissions_txref ON submissions(tx_ref);

CREATE TABLE IF NOT EXISTS attendees (
  id TEXT PRIMARY KEY NOT NULL,
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  normalised_name TEXT NOT NULL,
  gender TEXT NOT NULL,
  age_group TEXT NOT NULL,
  under_18 INTEGER NOT NULL DEFAULT 0,
  phone TEXT,
  guardian_name TEXT,
  guardian_phone TEXT,
  guardian_consented_at INTEGER,
  cancelled_at INTEGER,
  anonymised_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attendees_submission ON attendees(submission_id);
CREATE INDEX IF NOT EXISTS idx_attendees_norm_name ON attendees(normalised_name);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_id TEXT,
  device_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_push_device ON push_subscriptions(device_id);

CREATE TABLE IF NOT EXISTS follows (
  id TEXT PRIMARY KEY NOT NULL,
  family_id TEXT NOT NULL REFERENCES event_families(id) ON DELETE CASCADE,
  user_id TEXT,
  device_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_follows_family ON follows(family_id);
CREATE INDEX IF NOT EXISTS idx_follows_user ON follows(user_id);
CREATE INDEX IF NOT EXISTS idx_follows_device ON follows(device_id);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY NOT NULL,
  audience_type TEXT NOT NULL,
  audience_id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_audience ON notifications(audience_type, audience_id, created_at);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  run_at INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  done_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_due ON jobs(done_at, run_at);

CREATE TABLE IF NOT EXISTS email_queue (
  id TEXT PRIMARY KEY NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  priority TEXT NOT NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  html_body TEXT NOT NULL,
  text_body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  expires_at INTEGER NOT NULL,
  sent_at INTEGER,
  dropped_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_queue_pending ON email_queue(sent_at, dropped_at, priority);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY NOT NULL,
  actor_user_id TEXT,
  actor_label TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);

CREATE TABLE IF NOT EXISTS usage_counters (
  day TEXT NOT NULL,
  counter TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (day, counter)
);

CREATE TABLE IF NOT EXISTS stored_files (
  key TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  delete_after INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_delete_after ON stored_files(delete_after);

-- Seed 13 categories (Spec §5)
INSERT OR IGNORE INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES
  ('cat-ay-programme', 'AY Programme', '#1D4ED8', 1, 1, 1767000000000, 1767000000000),
  ('cat-camp-meeting', 'Camp Meeting', '#15803D', 2, 1, 1767000000000, 1767000000000),
  ('cat-retreat', 'Retreat', '#7C3AED', 3, 1, 1767000000000, 1767000000000),
  ('cat-convention', 'Convention/Congress', '#B45309', 4, 1, 1767000000000, 1767000000000),
  ('cat-camporee', 'Camporee', '#4D7C0F', 5, 1, 1767000000000, 1767000000000),
  ('cat-leaders-meeting', 'Leaders'' Meeting', '#0F766E', 6, 1, 1767000000000, 1767000000000),
  ('cat-training', 'Training', '#0369A1', 7, 1, 1767000000000, 1767000000000),
  ('cat-evangelism', 'Evangelism & Outreach', '#BE123C', 8, 1, 1767000000000, 1767000000000),
  ('cat-week-of-prayer', 'Week of Prayer', '#6D28D9', 9, 1, 1767000000000, 1767000000000),
  ('cat-special-sabbath', 'Special Sabbath', '#A16207', 10, 1, 1767000000000, 1767000000000),
  ('cat-investiture', 'Investiture', '#C2410C', 11, 1, 1767000000000, 1767000000000),
  ('cat-sports-social', 'Sports & Social', '#047857', 12, 1, 1767000000000, 1767000000000),
  ('cat-other', 'Other', '#4B5563', 13, 1, 1767000000000, 1767000000000);

-- Placeholder top-level hierarchy (rename in Admin screen or replace before launch — Spec §25)
INSERT OR IGNORE INTO units (id, level, name, parent_id, active, created_at, updated_at) VALUES
  ('unit-gc', 'gc', 'General Conference Youth Ministries', NULL, 1, 1767000000000, 1767000000000),
  ('unit-division', 'division', 'West-Central Africa Division', 'unit-gc', 1, 1767000000000, 1767000000000),
  ('unit-union', 'union', 'Northern Nigeria Union Conference', 'unit-division', 1, 1767000000000, 1767000000000),
  ('unit-mission', 'mission', 'Abuja West Nigeria Mission', 'unit-union', 1, 1767000000000, 1767000000000);
