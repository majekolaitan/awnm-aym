-- Auto-generated test seed data
PRAGMA foreign_keys = OFF;
DELETE FROM stored_files;
DELETE FROM usage_counters;
DELETE FROM audit_log;
DELETE FROM email_queue;
DELETE FROM jobs;
DELETE FROM notifications;
DELETE FROM follows;
DELETE FROM push_subscriptions;
DELETE FROM attendees;
DELETE FROM submissions;
DELETE FROM exceptions;
DELETE FROM events;
DELETE FROM event_families;
DELETE FROM invitations;
DELETE FROM assignments;
DELETE FROM profiles;
DELETE FROM verification;
DELETE FROM session;
DELETE FROM account;
DELETE FROM user;
DELETE FROM app_rate_limits;
DELETE FROM rate_limit;
DELETE FROM categories;
DELETE FROM units;
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-ay-programme', 'AY Programme', '#1D4ED8', 1, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-camp-meeting', 'Camp Meeting', '#15803D', 2, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-retreat', 'Retreat', '#7C3AED', 3, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-convention', 'Convention/Congress', '#B45309', 4, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-camporee', 'Camporee', '#4D7C0F', 5, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-leaders-meeting', 'Leaders'' Meeting', '#0F766E', 6, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-training', 'Training', '#0369A1', 7, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-evangelism', 'Evangelism & Outreach', '#BE123C', 8, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-week-of-prayer', 'Week of Prayer', '#6D28D9', 9, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-special-sabbath', 'Special Sabbath', '#A16207', 10, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-investiture', 'Investiture', '#C2410C', 11, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-sports-social', 'Sports & Social', '#047857', 12, 1, 1798686022184, 1798686022184);
INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES ('cat-other', 'Other', '#4B5563', 13, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-gc', 'gc', 'General Conference Youth Ministries', NULL, NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-division', 'division', 'West-Central Africa Division', 'unit-gc', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-union', 'union', 'Northern Nigeria Union Conference', 'unit-division', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-mission', 'mission', 'Abuja West Nigeria Mission', 'unit-union', 'Zenith Bank', 'AWNM Youth Ministries', '1012345678', 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-zone-gwa', 'zone', 'Gwagwalada Zone', 'unit-mission', 'First Bank', 'Gwagwalada Zone AYM', '2012345678', 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-zone-kub', 'zone', 'Kubwa Zone', 'unit-mission', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-dist-gwa', 'district', 'Gwagwalada Central District', 'unit-zone-gwa', 'GTBank', 'Gwagwalada Central Dist AYM', '0123456789', 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-dist-lug', 'district', 'Lugbe District', 'unit-zone-gwa', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-dist-kub', 'district', 'Kubwa Central District', 'unit-zone-kub', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-ch-gwa', 'church', 'Gwagwalada Central SDA Church', 'unit-dist-gwa', 'Access Bank', 'Gwagwalada Central AY', '0011223344', 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-ch-dag', 'church', 'Dagiri SDA Church', 'unit-dist-gwa', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-ch-lug1', 'church', 'Lugbe Phase 1 SDA Church', 'unit-dist-lug', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-ch-kub1', 'church', 'Kubwa Phase 4 SDA Church', 'unit-dist-kub', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-ch-orphan', 'church', 'Zuba SDA Church', 'unit-dist-gwa', NULL, NULL, NULL, 1, 1798686022184, 1798686022184);
INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES ('unit-ch-inactive', 'church', 'Old Township Church (Inactive)', 'unit-dist-kub', NULL, NULL, NULL, 0, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-super', 'Super Admin', 'superadmin@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-super', 'Super Admin', '+2348030000001', 'unit-dist-gwa', 'unit-ch-gwa', NULL, 1, '2026-12-29', 1798686022184, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-mission', 'Daniel Bello (Mission Admin)', 'missionadmin@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-mission', 'Daniel Bello (Mission Admin)', '+2348030000002', 'unit-dist-gwa', 'unit-ch-gwa', NULL, 1, '2026-12-29', 1798686022184, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-zonal', 'Grace Musa (Zonal Leader)', 'zonal@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-zonal', 'Grace Musa (Zonal Leader)', '+2348030000003', 'unit-dist-gwa', 'unit-ch-gwa', NULL, 1, '2026-12-29', 1798686022184, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-district', 'Samuel Adeyemi (District Leader)', 'district@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-district', 'Samuel Adeyemi (District Leader)', '+2348030000004', 'unit-dist-gwa', 'unit-ch-gwa', NULL, 1, '2026-12-29', 1798686022184, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-church-a', 'Ruth Okafor (Church A Leader)', 'church.a@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-church-a', 'Ruth Okafor (Church A Leader)', '+2348030000005', 'unit-dist-gwa', 'unit-ch-gwa', NULL, 1, '2026-12-29', 1798686022184, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-church-b', 'Peter Ibrahim (Church B Leader)', 'church.b@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-church-b', 'Peter Ibrahim (Church B Leader)', '+2348030000006', 'unit-dist-gwa', 'unit-ch-dag', NULL, 1, '2026-12-29', 1798686022184, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-multi', 'Esther Yakubu (Multi-Unit)', 'multi@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-multi', 'Esther Yakubu (Multi-Unit)', '+2348030000007', 'unit-dist-lug', 'unit-ch-lug1', NULL, 1, '2026-12-29', 1798686022184, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-member', 'Chinedu Eze (Member)', 'member@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-member', 'Chinedu Eze (Member)', '+2348030000008', 'unit-dist-gwa', 'unit-ch-gwa', NULL, 1, '2026-12-29', 1798686022184, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES ('usr-incomplete', 'New User', 'newuser@aytest.local', 1, NULL, 1798686022184, 1798686022184);
INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES ('usr-incomplete', '', '', '', NULL, NULL, 0, '', 0, 1798599622184, 1, 1, 1, 1, 1798686022184, 1798686022184);
INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES ('asg-1', 'unit-mission', 'usr-mission', 'mission_admin', 'AWNM AY Director', 'usr-super', 1798686022184, 1798686022184);
INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES ('asg-2', 'unit-zone-gwa', 'usr-zonal', 'zonal_leader', 'Gwagwalada Zonal Coordinator', 'usr-super', 1798686022184, 1798686022184);
INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES ('asg-3', 'unit-dist-gwa', 'usr-district', 'district_leader', 'District AY Leader', 'usr-super', 1798686022184, 1798686022184);
INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES ('asg-4', 'unit-ch-gwa', 'usr-church-a', 'church_leader', 'AY Leader', 'usr-super', 1798686022184, 1798686022184);
INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES ('asg-5', 'unit-ch-dag', 'usr-church-b', 'church_leader', 'AY Leader', 'usr-super', 1798686022184, 1798686022184);
INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES ('asg-6', 'unit-ch-lug1', 'usr-multi', 'church_leader', 'Church AY Leader', 'usr-super', 1798686022184, 1798686022184);
INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES ('asg-7', 'unit-dist-lug', 'usr-multi', 'district_leader', 'District AY Leader', 'usr-super', 1798686022184, 1798686022184);
INSERT INTO invitations (id, unit_id, email, role, title, token, expires_at, accepted_at, created_by, created_at, updated_at) VALUES ('invi-seed-1', 'unit-ch-kub1', 'invited.leader@aytest.local', 'church_leader', 'Kubwa AY Leader', 'inv-test-token-1234', 1799895622184, NULL, 'usr-mission', 1798686022184, 1798686022184);
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-free-pub', 'FREE01', 'pathfinder-investiture-day', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-free-pub', 'fam-free-pub', 'unit-ch-gwa', 'Pathfinder Investiture Day', 'cat-investiture', 'Annual Pathfinder and Adventurer investiture ceremony. Bring full uniform.
More info: https://example.org/investiture',
      1799053200000, 1799064000000, 0, 'Africa/Lagos', 0,
      'Gwagwalada Central SDA Church', 'Plot 14 Phase 2', 'Gwagwalada', 'FCT', '',
      'Ruth Okafor', '+2348030000005', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      1, 'public', 50,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-church-a', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-last-spot', 'LAST01', 'district-leadership-clinic', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-last-spot', 'fam-last-spot', 'unit-dist-gwa', 'District Leadership Clinic (1 Spot Left)', 'cat-training', 'Capacity stress-test event. Starts with 2 of 3 places taken.',
      1799136000000, 1799154000000, 0, 'Africa/Lagos', 0,
      'Gwagwalada District Hall', '', 'Gwagwalada', 'FCT', '',
      'Samuel Adeyemi', '+2348030000004', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      1, 'public', 3,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-district', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-paid-camp', 'CAMP26', 'awnm-youth-camp-meeting', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-paid-camp', 'fam-paid-camp', 'unit-mission', 'AWNM Youth Camp Meeting', 'cat-camp-meeting', 'Mission-wide 3-day Youth Camp Meeting. Transfer fee using your exact reference.',
      1799589600000, 1799776800000, 0, 'Africa/Lagos', 0,
      'Mission Camp Ground', 'Airport Road', 'Lugbe', 'FCT', '',
      'Daniel Bello', '+2348030000002', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      1, 'public', 100,
      NULL, NULL, 7,
      250000, 48, 1, 30,
      'Zenith Bank', 'AWNM Youth Ministries', '1012345678',
      1, 'usr-mission', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-weekly-ay', 'AYWK01', 'weekly-ay-programme', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-weekly-ay', 'fam-weekly-ay', 'unit-ch-gwa', 'Weekly Saturday AY Programme', 'cat-ay-programme', 'Every Sabbath afternoon at 4:00 pm — Bible study, singing, and youth outreach.',
      1797692400000, 1797699600000, 0, 'Africa/Lagos', 0,
      'Gwagwalada Central SDA Church', '', 'Gwagwalada', 'FCT', '',
      'Ruth Okafor', '+2348030000005', NULL,
      '{"freq":"weekly","interval":1,"weekdays":[6],"endMode":"never"}', NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      1, 'public', 40,
      NULL, NULL, 30,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-church-a', 1798686022184, 1798686022184
    );
INSERT INTO exceptions (event_id, occurrence_key, cancelled, reason, start_at, end_at, all_day, venue, town, street, state, online_only, online_link, title, description, created_at, updated_at) VALUES ('ev-weekly-ay', '2027-01-02T16:00', 0, 'Moved for combined Sabbath', 1798984800000, 1798992000000, 0, 'Church Youth Annex', 'Gwagwalada', NULL, NULL, NULL, NULL, 'Weekly AY (Sunday Special)', NULL, 1798686022184, 1798686022184);
INSERT INTO exceptions (event_id, occurrence_key, cancelled, reason, start_at, end_at, all_day, venue, town, street, state, online_only, online_link, title, description, created_at, updated_at) VALUES ('ev-weekly-ay', '2027-01-09T16:00', 1, 'No AY this week: Zonal Rally', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1798686022184, 1798686022184);
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-dist-rally', 'CLSH01', 'gwagwalada-district-rally', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-dist-rally', 'fam-dist-rally', 'unit-dist-gwa', 'Gwagwalada District Youth Rally', 'cat-evangelism', 'District rally used to verify clash detection when Church A schedules overlapping hours.',
      1799506800000, 1799514000000, 0, 'Africa/Lagos', 0,
      'District Pavilion', '', 'Gwagwalada', 'FCT', '',
      'Samuel Adeyemi', '+2348030000004', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      0, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-district', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-church-a-sun', 'CHUA01', 'church-a-choir-rehearsal', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-church-a-sun', 'fam-church-a-sun', 'unit-ch-gwa', 'Church A Youth Choir Rehearsal', 'cat-other', 'Standalone Church A afternoon rehearsal (2:00-5:00 pm).',
      1799413200000, 1799424000000, 0, 'Africa/Lagos', 0,
      'Gwagwalada Central Sanctuary', '', 'Gwagwalada', 'FCT', '',
      'Ruth Okafor', '+2348030000005', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      0, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-church-a', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-mem-only', 'MEMB01', 'zonal-prayer-vigil', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-mem-only', 'fam-mem-only', 'unit-zone-gwa', 'Zonal Online Week of Prayer', 'cat-week-of-prayer', 'Members-only registration test (online only).',
      1798999200000, 1799006400000, 0, 'Africa/Lagos', 1,
      '', '', '', 'FCT', 'https://meet.example.org/awnm-prayer',
      'Grace Musa', '+2348030000003', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      1, 'members', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-zonal', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-ldr-only', 'LEDR01', 'mission-executive-council', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-ldr-only', 'fam-ldr-only', 'unit-mission', 'Mission AY Leaders Council', 'cat-leaders-meeting', 'Leaders-only registration test.',
      1799312400000, 1799326800000, 0, 'Africa/Lagos', 0,
      'Mission Conference Room', '', 'Abuja', 'FCT', '',
      'Daniel Bello', '+2348030000002', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      1, 'leaders', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-mission', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-allday', 'ALLD01', 'global-youth-day-outreach', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-allday', 'fam-allday', 'unit-union', 'Global Youth Day', 'cat-special-sabbath', 'All-day union-wide community outreach.',
      1799708400000, 1799794800000, 1, 'Africa/Lagos', 0,
      'Across All Churches', '', 'Abuja', 'FCT', '',
      'Daniel Bello', '+2348030000002', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      0, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-mission', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-gc-tz', 'GCTZ01', 'gc-youth-townhall', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-gc-tz', 'fam-gc-tz', 'unit-gc', 'GC Global Youth Townhall', 'cat-convention', 'Broadcast from Maryland (America/New_York) showing dual time zones.',
      1800032400000, 1800039600000, 0, 'America/New_York', 1,
      '', '', '', 'Outside Nigeria', 'https://youtube.com/live/example',
      'Daniel Bello', '+2348030000002', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      0, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-mission', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-draft', 'DRFT01', 'youth-sports-draft', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-draft', 'fam-draft', 'unit-ch-gwa', 'Youth Sports Day (Draft)', 'cat-sports-social', 'Unpublished draft for Church A leader.',
      1799229600000, 1799244000000, 0, 'Africa/Lagos', 0,
      'Town Stadium', '', 'Gwagwalada', 'FCT', '',
      'Ruth Okafor', '+2348030000005', NULL,
      NULL, NULL, NULL,
      'draft', NULL, NULL,
      '["1d","1h"]', 1, NULL,
      0, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-church-a', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-hidden', 'HIDN01', 'hidden-retreat-test', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-hidden', 'fam-hidden', 'unit-ch-dag', 'Dagiri Youth Retreat (Hidden)', 'cat-retreat', 'Hidden by Mission admin for venue confirmation.',
      1799316000000, 1799326800000, 0, 'Africa/Lagos', 0,
      'Dagiri Hall', '', 'Gwagwalada', 'FCT', '',
      'Ruth Okafor', '+2348030000005', NULL,
      NULL, NULL, NULL,
      'hidden', 'Venue confirmation pending', NULL,
      '["1d","1h"]', 1, 1798686022184,
      0, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-church-b', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-cancelled', 'CANC01', 'lugbe-cancelled-summit', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-cancelled', 'fam-cancelled', 'unit-dist-lug', 'Lugbe Youth Summit', 'cat-convention', 'Cancelled event still visible with label.',
      1799402400000, 1799413200000, 0, 'Africa/Lagos', 0,
      'Lugbe Civic Centre', '', 'Lugbe', 'FCT', '',
      'Esther Yakubu', '+2348030000007', NULL,
      NULL, NULL, NULL,
      'cancelled', NULL, 'Postponed until next quarter',
      '["1d","1h"]', 1, 1798686022184,
      0, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-multi', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-orphan', 'ORPH01', 'zuba-youth-fellowship', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-orphan', 'fam-orphan', 'unit-ch-orphan', 'Zuba Orphaned-Unit Fellowship', 'cat-ay-programme', 'Published for Zuba SDA Church (no active leader) so Mission Admin can test orphaned-unit access.',
      1799488800000, 1799496000000, 0, 'Africa/Lagos', 0,
      'Zuba SDA Church', '', 'Zuba', 'FCT', '',
      'Ruth Okafor', '+2348030000005', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      1, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-mission', 1798686022184, 1798686022184
    );
INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES ('fam-past-old', 'PAST01', 'last-year-camporee', 1798686022184, 1798686022184);
INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      'ev-past-old', 'fam-past-old', 'unit-mission', 'Historical Mission Camporee (120d ago)', 'cat-camporee', 'Older than 90 days; loads only when "Include past" is checked.',
      1788339600000, 1788512400000, 0, 'Africa/Lagos', 0,
      'Abuja Stadium', '', 'Abuja', 'FCT', '',
      'Daniel Bello', '+2348030000002', NULL,
      NULL, NULL, NULL,
      'published', NULL, NULL,
      '["1d","1h"]', 1, 1798686022184,
      0, 'public', NULL,
      NULL, NULL, 7,
      0, NULL, 1, 30,
      NULL, NULL, NULL,
      1, 'usr-mission', 1798686022184, 1798686022184
    );
INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, consent_version, consented_at, created_at, updated_at) VALUES ('sub-last-1', 'ev-last-spot', 'single', NULL, 'seed-idem-last-1', 'AY27-LAST01', 0, 'guest1@aytest.local', '+2348091111111', 'Dagiri SDA Church', 'confirmed', 0, 0, '2026-12-29', 1798686022184, 1798686022184, 1798686022184);
INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-last-1', 'sub-last-1', 'AY27-LAST01', 'Tunde Bakare', 'tunde bakare', 'male', 'young_adult', 0, '+2348091111111', 1798686022184, 1798686022184);
INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-last-2', 'sub-last-1', 'AY27-LAST02', 'Amina Yusuf', 'amina yusuf', 'female', 'ambassador', 0, '+2348092222222', 1798686022184, 1798686022184);
INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, hold_expires_at, consent_version, consented_at, created_at, updated_at) VALUES ('sub-paid-pend', 'ev-paid-camp', 'single', 'usr-member', 'seed-idem-pend', 'AY27-PEND01', 0, 'member@aytest.local', '+2348030000008', 'Gwagwalada Central SDA Church', 'pending_payment', 250000, 250000, 1798815622184, '2026-12-29', 1798686022184, 1798686022184, 1798686022184);
INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-paid-pend', 'sub-paid-pend', 'AY27-PEND01', 'Chinedu Eze', 'chinedu eze', 'male', 'young_adult', 0, '+2348030000008', 1798686022184, 1798686022184);
INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, sender_name, tx_ref, consent_version, consented_at, created_at, updated_at) VALUES ('sub-paid-proof1', 'ev-paid-camp', 'single', NULL, 'seed-idem-proof1', 'AY27-PRUF01', 0, 'guest2@aytest.local', '+2348093333333', 'Lugbe Phase 1 SDA Church', 'proof_submitted', 250000, 250000, 'Kelechi Nwosu', 'NIP-99887766', '2026-12-29', 1798686022184, 1798686022184, 1798686022184);
INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-paid-proof1', 'sub-paid-proof1', 'AY27-PRUF01', 'Kelechi Nwosu', 'kelechi nwosu', 'male', 'young_adult', 0, '+2348093333333', 1798686022184, 1798686022184);
INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, sender_name, tx_ref, consent_version, consented_at, created_at, updated_at) VALUES ('sub-paid-proof2', 'ev-paid-camp', 'single', NULL, 'seed-idem-proof2', 'AY27-PRUF02', 0, 'guest3@aytest.local', '+2348094444444', 'Kubwa Phase 4 SDA Church', 'proof_submitted', 250000, 250000, 'Maryam Danjuma', 'NIP-99887766', '2026-12-29', 1798686022184, 1798686022184, 1798686022184);
INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-paid-proof2', 'sub-paid-proof2', 'AY27-PRUF02', 'Maryam Danjuma', 'maryam danjuma', 'female', 'ambassador', 0, '+2348094444444', 1798686022184, 1798686022184);
INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, hold_expires_at, consent_version, consented_at, created_at, updated_at) VALUES ('sub-paid-exp', 'ev-paid-camp', 'single', NULL, 'seed-idem-exp', 'AY27-EXPR01', 0, 'expired@aytest.local', '+2348095555555', 'Zuba SDA Church', 'pending_payment', 250000, 250000, 1798678822184, '2026-12-29', 1798686022184, 1798506022184, 1798506022184);
INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-paid-exp', 'sub-paid-exp', 'AY27-EXPR01', 'Johnbull Ojo', 'johnbull ojo', 'male', 'young_adult', 0, '+2348095555555', 1798506022184, 1798506022184);
INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, consent_version, consented_at, created_at, updated_at) VALUES ('sub-series-1', 'ev-weekly-ay', '2027-01-16T16:00', 'usr-member', 'seed-idem-ser1', 'AY27-SERS01', 0, 'member@aytest.local', '+2348030000008', 'Gwagwalada Central SDA Church', 'confirmed', 0, 0, '2026-12-29', 1798686022184, 1798686022184, 1798686022184);
INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-series-1', 'sub-series-1', 'AY27-SERS01', 'Chinedu Eze', 'chinedu eze', 'male', 'young_adult', 0, '+2348030000008', 1798686022184, 1798686022184);
INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, consent_version, consented_at, created_at, updated_at) VALUES ('sub-orphan-1', 'ev-orphan', 'single', NULL, 'seed-idem-orph', 'AY27-ORPH01', 0, 'zuba.guest@aytest.local', '+2348096666666', 'Zuba SDA Church', 'confirmed', 0, 0, '2026-12-29', 1798686022184, 1798686022184, 1798686022184);
INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-orphan-1', 'sub-orphan-1', 'AY27-ORPH01', 'Sadiq Musa', 'sadiq musa', 'male', 'young_adult', 0, '+2348096666666', 1798686022184, 1798686022184);
INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at) VALUES ('notif-1', 'unit_feed', 'unit-ch-gwa', 'new_event', 'New event: Pathfinder Investiture Day', 'Annual Pathfinder and Adventurer investiture ceremony.', '/e/pathfinder-investiture-day-FREE01', 1798678822184);
INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at) VALUES ('notif-2', 'unit_leaders', 'unit-mission', 'proof_submitted', 'Payment proof submitted', 'Kelechi Nwosu uploaded proof for AWNM Youth Camp Meeting.', '/manage/events/ev-paid-camp/registrations', 1798682422184);
INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at) VALUES ('aud-1', 'usr-super', 'superadmin@aytest.local', 'seed_initialized', 'system', 'local', 'Reset and seeded local test dataset', 1798686022184);
PRAGMA foreign_keys = ON;
