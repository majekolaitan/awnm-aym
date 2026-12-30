-- Local development & manual testing seed for AY Events & Programmes
-- Idempotent (INSERT OR IGNORE) so it can be re-run safely on local D1.
-- Usage: npm run db:seed:local

-- 1. Sample Zones, Districts, and Local Churches under Abuja West Nigeria Mission ('unit-mission')
INSERT OR IGNORE INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES
  ('zn-kubwa', 'zone', 'Kubwa Zone', 'unit-mission', 'First Bank', 'AYM Kubwa Zone', '2011223344', 1, 1767000000000, 1767000000000),
  ('zn-gwagwalada', 'zone', 'Gwagwalada Zone', 'unit-mission', NULL, NULL, NULL, 1, 1767000000000, 1767000000000),
  ('ds-kubwa', 'district', 'Kubwa District', 'zn-kubwa', 'Zenith Bank', 'AYM Kubwa District', '1012345678', 1, 1767000000000, 1767000000000),
  ('ds-bwari', 'district', 'Bwari District', 'zn-kubwa', NULL, NULL, NULL, 1, 1767000000000, 1767000000000),
  ('ds-gwag', 'district', 'Gwagwalada Central District', 'zn-gwagwalada', NULL, NULL, NULL, 1, 1767000000000, 1767000000000),
  ('ch-kubwa-central', 'church', 'Kubwa Central SDA Church', 'ds-kubwa', 'Access Bank', 'Kubwa Central AY', '0011223344', 1, 1767000000000, 1767000000000),
  ('ch-arab-road', 'church', 'Arab Road SDA Church', 'ds-kubwa', NULL, NULL, NULL, 1, 1767000000000, 1767000000000),
  ('ch-bwari-central', 'church', 'Bwari Central SDA Church', 'ds-bwari', NULL, NULL, NULL, 1, 1767000000000, 1767000000000),
  ('ch-gwag-central', 'church', 'Gwagwalada Central SDA Church', 'ds-gwag', NULL, NULL, NULL, 1, 1767000000000, 1767000000000);

-- 2. Sample Users & Profiles (sign in via email OTP in dev, or add your own email)
INSERT OR IGNORE INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES
  ('usr-admin', 'Mission Youth Director', 'admin@awnm.test', 1, NULL, 1767000000000, 1767000000000),
  ('usr-dist', 'Kubwa District Leader', 'district@awnm.test', 1, NULL, 1767000000000, 1767000000000),
  ('usr-member', 'Ada Obi', 'member@awnm.test', 1, NULL, 1767000000000, 1767000000000);

INSERT OR IGNORE INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES
  ('usr-admin', 'Mission Youth Director', '+2348060000001', 'ds-kubwa', 'ch-kubwa-central', NULL, 1, '2026-12-29', 1767000000000, 1767000000000, 1, 1, 1, 1, 1767000000000, 1767000000000),
  ('usr-dist', 'Kubwa District Leader', '+2348060000002', 'ds-kubwa', 'ch-kubwa-central', NULL, 1, '2026-12-29', 1767000000000, 1767000000000, 1, 1, 1, 1, 1767000000000, 1767000000000),
  ('usr-member', 'Ada Obi', '+2348060000003', 'ds-kubwa', 'ch-kubwa-central', NULL, 1, '2026-12-29', 1767000000000, 1767000000000, 1, 1, 1, 1, 1767000000000, 1767000000000);

-- 3. Leadership Assignments
INSERT OR IGNORE INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES
  ('asg-admin', 'unit-mission', 'usr-admin', 'mission_admin', 'Youth Director', 'usr-admin', 1767000000000, 1767000000000),
  ('asg-dist', 'ds-kubwa', 'usr-dist', 'district_leader', 'District AY Leader', 'usr-admin', 1767000000000, 1767000000000);

-- 4. Event Families
INSERT OR IGNORE INTO event_families (id, code, slug, created_at, updated_at) VALUES
  ('fam-ay-sat', 'AY27WK', 'weekly-ay-programme', 1767000000000, 1767000000000),
  ('fam-camp', 'CMP27A', 'mission-youth-camp-meeting', 1767000000000, 1767000000000),
  ('fam-rally', 'RLY27K', 'kubwa-district-youth-rally', 1767000000000, 1767000000000),
  ('fam-online', 'TRN27O', 'ambassador-leadership-training', 1767000000000, 1767000000000);

-- 5. Sample Events (timestamps in Jan–Feb 2027 WAT)
-- 5a. Recurring Saturday AY Programme (Kubwa Central, every Saturday 4:00–6:00 pm WAT)
INSERT OR IGNORE INTO events (
  id, family_id, unit_id, title, category_id, description,
  start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
  contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
  status, reminders_json, notify_members, reg_enabled, reg_eligibility, reg_capacity,
  reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size, version, created_by, created_at, updated_at
) VALUES (
  'ev-ay-sat', 'fam-ay-sat', 'ch-kubwa-central', 'Weekly AY Programme', 'cat-ay-programme',
  'Join us every Sabbath afternoon for Bible study, music, and youth fellowship.',
  1799506800000, 1799514000000, 0, 'Africa/Lagos', 0, 'Kubwa Central Church Hall', 'Phase 4', 'Kubwa', 'FCT', '',
  'Bro. Tunde', '+2348060000010', NULL, '{"freq":"weekly","interval":1,"weekdays":[6],"endMode":"never"}', NULL, NULL,
  'published', '["1d","1h"]', 1, 0, 'public', NULL,
  0, NULL, 1, 30, 1, 'usr-dist', 1767000000000, 1767000000000
);

-- Exception on 2027-01-23T16:00: moved to 5:00 pm with updated title
INSERT OR IGNORE INTO exceptions (
  event_id, occurrence_key, cancelled, reason, start_at, end_at, all_day, venue, town, street, state, online_only, online_link, title, description, created_at, updated_at
) VALUES (
  'ev-ay-sat', '2027-01-23T16:00', 0, NULL, 1800720000000, 1800727200000, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
  'Weekly AY Programme (Special Praise)', NULL, 1767000000000, 1767000000000
);

-- 5b. Paid Mission Camp Meeting (all-day 4-day event, ₦2,500, capacity 100, 48h hold)
INSERT OR IGNORE INTO events (
  id, family_id, unit_id, title, category_id, description,
  start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
  contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
  status, reminders_json, notify_members, reg_enabled, reg_eligibility, reg_capacity,
  reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
  bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
) VALUES (
  'ev-camp', 'fam-camp', 'unit-mission', 'Mission Youth Camp Meeting 2027', 'cat-camp-meeting',
  'Annual Abuja West Nigeria Mission Youth Camp Meeting. Bring your Bible and camp kit.',
  1801522800000, 1801868340000, 1, 'Africa/Lagos', 0, 'AWNM Campground', 'Airport Road', 'Abuja', 'FCT', '',
  'Pastor Dan', '+2348060000011', NULL, NULL, NULL, NULL,
  'published', '["7d","1d"]', 1, 1, 'public', 100,
  250000, 48, 1, 30,
  'First Bank', 'AWNM Youth Ministries', '2011223344', 1, 'usr-admin', 1767000000000, 1767000000000
);

-- 5c. Free District Youth Rally (Kubwa District, Sat 16 Jan 2027 2:00–5:00 pm WAT)
INSERT OR IGNORE INTO events (
  id, family_id, unit_id, title, category_id, description,
  start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
  contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
  status, reminders_json, notify_members, reg_enabled, reg_eligibility, reg_capacity,
  reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size, version, created_by, created_at, updated_at
) VALUES (
  'ev-rally', 'fam-rally', 'ds-kubwa', 'Kubwa District Youth Rally', 'cat-convention',
  'Combined district youth rally with Bible quiz and choir ministration.',
  1800104400000, 1800115200000, 0, 'Africa/Lagos', 0, 'Kubwa Central Church', 'Phase 4', 'Kubwa', 'FCT', '',
  'Sis. Grace', '+2348060000012', NULL, NULL, NULL, NULL,
  'published', '["1d","1h"]', 1, 1, 'public', 50,
  0, NULL, 1, 30, 1, 'usr-dist', 1767000000000, 1767000000000
);

-- 5d. Online-only Leaders Training (Gwagwalada Zone)
INSERT OR IGNORE INTO events (
  id, family_id, unit_id, title, category_id, description,
  start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
  contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
  status, reminders_json, notify_members, reg_enabled, reg_eligibility, reg_capacity,
  reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size, version, created_by, created_at, updated_at
) VALUES (
  'ev-online', 'fam-online', 'zn-gwagwalada', 'Ambassador Leadership Training', 'cat-training',
  'Online leadership workshop for Ambassador club officers.',
  1800385200000, 1800392400000, 0, 'Africa/Lagos', 1, '', '', '', 'FCT', 'https://meet.google.com/abc-defg-hij',
  'Elder Musa', '+2348060000013', NULL, NULL, NULL, NULL,
  'published', '["1d","1h"]', 1, 1, 'leaders', 200,
  0, NULL, 0, 30, 1, 'usr-admin', 1767000000000, 1767000000000
);
