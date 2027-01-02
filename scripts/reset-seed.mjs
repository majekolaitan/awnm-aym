#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DB_NAME = process.env.D1_DATABASE_NAME || 'ay-events-db';
const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'admin@awnm.test')
  .trim()
  .toLowerCase();
const SUPER_ADMIN_NAME = (process.env.SUPER_ADMIN_NAME || 'Super Admin').trim();
const SUPER_ADMIN_PHONE = (process.env.SUPER_ADMIN_PHONE || '+2348000000000').trim();
const CONSENT_VERSION = '2026-12-29';

const NOW = Date.now();

function sqlStr(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

const units = [
  ['unit-awnm', 'mission', 'Abuja West Nigeria Mission (AWNM)', null],
  ['unit-zone-acc', 'zone', 'Abuja City Center Zone', 'unit-awnm'],
  ['unit-dist-durumi', 'district', 'Durumi District', 'unit-zone-acc'],
  ['unit-ch-central', 'church', 'SDA Central Church', 'unit-dist-durumi'],
];

const cats = [
  ['cat-ay-programme', 'AY Programme', '#1D4ED8', 1],
  ['cat-camp-meeting', 'Camp Meeting', '#15803D', 2],
  ['cat-retreat', 'Retreat', '#7C3AED', 3],
  ['cat-convention', 'Convention/Congress', '#B45309', 4],
  ['cat-camporee', 'Camporee', '#4D7C0F', 5],
  ['cat-leaders-meeting', "Leaders' Meeting", '#0F766E', 6],
  ['cat-training', 'Training', '#0369A1', 7],
  ['cat-evangelism', 'Evangelism & Outreach', '#BE123C', 8],
  ['cat-week-of-prayer', 'Week of Prayer', '#6D28D9', 9],
  ['cat-special-sabbath', 'Special Sabbath', '#A16207', 10],
  ['cat-investiture', 'Investiture', '#C2410C', 11],
  ['cat-sports-social', 'Sports & Social', '#047857', 12],
  ['cat-other', 'Other', '#4B5563', 13],
];

const adminUserId = 'usr-super-admin';

const lines = [
  // Clear all tables in foreign-key-safe order
  'DELETE FROM attendees;',
  'DELETE FROM submissions;',
  'DELETE FROM exceptions;',
  'DELETE FROM follows;',
  'DELETE FROM events;',
  'DELETE FROM event_families;',
  'DELETE FROM invitations;',
  'DELETE FROM assignments;',
  'DELETE FROM notifications;',
  'DELETE FROM jobs;',
  'DELETE FROM email_queue;',
  'DELETE FROM push_subscriptions;',
  'DELETE FROM profiles;',
  'DELETE FROM session;',
  'DELETE FROM account;',
  'DELETE FROM verification;',
  'DELETE FROM rate_limit;',
  'DELETE FROM app_rate_limits;',
  'DELETE FROM audit_log;',
  'DELETE FROM usage_counters;',
  'DELETE FROM stored_files;',
  'DELETE FROM categories;',
  'DELETE FROM user;',
  'DELETE FROM units;',
  '',
  // Units hierarchy
  ...units.map(
    ([id, level, name, parentId]) =>
      `INSERT INTO units (id, level, name, parent_id, active, created_at, updated_at) VALUES (${sqlStr(id)}, ${sqlStr(level)}, ${sqlStr(name)}, ${sqlStr(parentId)}, 1, ${NOW}, ${NOW});`,
  ),
  '',
  // Categories
  ...cats.map(
    ([id, name, colour, sortOrder]) =>
      `INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES (${sqlStr(id)}, ${sqlStr(name)}, ${sqlStr(colour)}, ${sortOrder}, 1, ${NOW}, ${NOW});`,
  ),
  '',
  // Super admin user + complete profile + mission_admin assignment
  `INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES (${sqlStr(adminUserId)}, ${sqlStr(SUPER_ADMIN_NAME)}, ${sqlStr(SUPER_ADMIN_EMAIL)}, 1, NULL, ${NOW}, ${NOW});`,
  `INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES (${sqlStr(adminUserId)}, ${sqlStr(SUPER_ADMIN_NAME)}, ${sqlStr(SUPER_ADMIN_PHONE)}, 'unit-dist-durumi', 'unit-ch-central', NULL, 1, ${sqlStr(CONSENT_VERSION)}, ${NOW}, ${NOW}, 1, 1, 1, 1, ${NOW}, ${NOW});`,
  `INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES ('asg-super-admin', 'unit-awnm', ${sqlStr(adminUserId)}, 'mission_admin', 'Super Admin', ${sqlStr(adminUserId)}, ${NOW}, ${NOW});`,
  '',
];

const tempDir = mkdtempSync(join(tmpdir(), 'ay-reset-seed-'));
const sqlFile = join(tempDir, 'reset-seed.sql');

try {
  writeFileSync(sqlFile, lines.join('\n'), 'utf8');
  execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', DB_NAME, '--local', `--file=${sqlFile}`],
    { stdio: 'inherit', shell: process.platform === 'win32' },
  );
  // Clear persisted local Durable Object state so CatalogueDO rebuilds from the fresh D1 seed
  const doStateDir = join(process.cwd(), '.wrangler', 'state', 'v3', 'do');
  rmSync(doStateDir, { recursive: true, force: true });

  console.log(`\nReset and seeded local D1 (${DB_NAME}):`);
  console.log(`- Local DO cache: cleared (.wrangler/state/v3/do)`);
  console.log(`- Units: ${units.length}`);
  console.log(`- Categories: ${cats.length}`);
  console.log(`- Super Admin: ${SUPER_ADMIN_EMAIL}`);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}