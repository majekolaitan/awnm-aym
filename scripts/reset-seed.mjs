#!/usr/bin/env node
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LAGOS_OFFSET_MS = 60 * 60 * 1000; // UTC+1
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const now = Date.now();

// Compute Lagos calendar date helpers
function lagosDateParts(ms) {
  const d = new Date(ms + LAGOS_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    dow: d.getUTCDay(), // 0=Sun..6=Sat
  };
}

function lagosMs(y, m, d, hh = 0, mm = 0) {
  return Date.UTC(y, m - 1, d, hh, mm, 0, 0) - LAGOS_OFFSET_MS;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dateKey(ms) {
  const p = lagosDateParts(ms);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
}

function occKey(ms) {
  const d = new Date(ms + LAGOS_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function addDaysLagos(baseMs, days, hh = 0, mm = 0) {
  const p = lagosDateParts(baseMs + days * DAY_MS);
  return lagosMs(p.y, p.m, p.d, hh, mm);
}

// Find Saturday relative to today (offsetWeeks=0 => this/next Saturday, -2 => 2 Saturdays ago)
const todayParts = lagosDateParts(now);
const daysToNextSat = (6 - todayParts.dow + 7) % 7 || 7;
function satMs(offsetWeeks, hh = 16, mm = 0) {
  return addDaysLagos(now, daysToNextSat + offsetWeeks * 7, hh, mm);
}

const sqlEsc = (val) => {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? '1' : '0';
  return `'${String(val).replace(/'/g, "''")}'`;
};

const rows = [];
const push = (s) => rows.push(s);

push('-- Auto-generated test seed data');
push('PRAGMA foreign_keys = OFF;');

// Clear all mutable & seeded tables
const tablesToClear = [
  'stored_files',
  'usage_counters',
  'audit_log',
  'email_queue',
  'jobs',
  'notifications',
  'follows',
  'push_subscriptions',
  'attendees',
  'submissions',
  'exceptions',
  'events',
  'event_families',
  'invitations',
  'assignments',
  'profiles',
  'verification',
  'session',
  'account',
  'user',
  'app_rate_limits',
  'rate_limit',
  'categories',
  'units',
];
for (const t of tablesToClear) {
  push(`DELETE FROM ${t};`);
}

// 1. Seed 13 Categories (Spec §5)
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
for (const [id, name, colour, sortOrder] of cats) {
  push(
    `INSERT INTO categories (id, name, colour, sort_order, active, created_at, updated_at) VALUES (${sqlEsc(id)}, ${sqlEsc(name)}, ${sqlEsc(colour)}, ${sortOrder}, 1, ${now}, ${now});`,
  );
}

// 2. Seed Organisational Units Hierarchy
const unitSeeds = [
  ['unit-gc', 'gc', 'General Conference Youth Ministries', null, null, null, null, 1],
  ['unit-division', 'division', 'West-Central Africa Division', 'unit-gc', null, null, null, 1],
  ['unit-union', 'union', 'Northern Nigeria Union Conference', 'unit-division', null, null, null, 1],
  ['unit-mission', 'mission', 'Abuja West Nigeria Mission', 'unit-union', 'Zenith Bank', 'AWNM Youth Ministries', '1012345678', 1],

  ['unit-zone-gwa', 'zone', 'Gwagwalada Zone', 'unit-mission', 'First Bank', 'Gwagwalada Zone AYM', '2012345678', 1],
  ['unit-zone-kub', 'zone', 'Kubwa Zone', 'unit-mission', null, null, null, 1],

  ['unit-dist-gwa', 'district', 'Gwagwalada Central District', 'unit-zone-gwa', 'GTBank', 'Gwagwalada Central Dist AYM', '0123456789', 1],
  ['unit-dist-lug', 'district', 'Lugbe District', 'unit-zone-gwa', null, null, null, 1],
  ['unit-dist-kub', 'district', 'Kubwa Central District', 'unit-zone-kub', null, null, null, 1],

  ['unit-ch-gwa', 'church', 'Gwagwalada Central SDA Church', 'unit-dist-gwa', 'Access Bank', 'Gwagwalada Central AY', '0011223344', 1],
  ['unit-ch-dag', 'church', 'Dagiri SDA Church', 'unit-dist-gwa', null, null, null, 1],
  ['unit-ch-lug1', 'church', 'Lugbe Phase 1 SDA Church', 'unit-dist-lug', null, null, null, 1],
  ['unit-ch-kub1', 'church', 'Kubwa Phase 4 SDA Church', 'unit-dist-kub', null, null, null, 1],
  // Orphaned church (no active leaders -> Mission Admin can manage registrations)
  ['unit-ch-orphan', 'church', 'Zuba SDA Church', 'unit-dist-gwa', null, null, null, 1],
  // Deactivated church
  ['unit-ch-inactive', 'church', 'Old Township Church (Inactive)', 'unit-dist-kub', null, null, null, 0],
];

for (const [id, level, name, parentId, bank, accName, accNum, active] of unitSeeds) {
  push(
    `INSERT INTO units (id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at) VALUES (${sqlEsc(id)}, ${sqlEsc(level)}, ${sqlEsc(name)}, ${sqlEsc(parentId)}, ${sqlEsc(bank)}, ${sqlEsc(accName)}, ${sqlEsc(accNum)}, ${active}, ${now}, ${now});`,
  );
}

// 3. Seed Users, Profiles, Assignments & Pending Invitation
const users = [
  ['usr-super', 'Super Admin', 'superadmin@aytest.local', '+2348030000001', 'unit-dist-gwa', 'unit-ch-gwa', 1],
  ['usr-mission', 'Daniel Bello (Mission Admin)', 'missionadmin@aytest.local', '+2348030000002', 'unit-dist-gwa', 'unit-ch-gwa', 1],
  ['usr-zonal', 'Grace Musa (Zonal Leader)', 'zonal@aytest.local', '+2348030000003', 'unit-dist-gwa', 'unit-ch-gwa', 1],
  ['usr-district', 'Samuel Adeyemi (District Leader)', 'district@aytest.local', '+2348030000004', 'unit-dist-gwa', 'unit-ch-gwa', 1],
  ['usr-church-a', 'Ruth Okafor (Church A Leader)', 'church.a@aytest.local', '+2348030000005', 'unit-dist-gwa', 'unit-ch-gwa', 1],
  ['usr-church-b', 'Peter Ibrahim (Church B Leader)', 'church.b@aytest.local', '+2348030000006', 'unit-dist-gwa', 'unit-ch-dag', 1],
  ['usr-multi', 'Esther Yakubu (Multi-Unit)', 'multi@aytest.local', '+2348030000007', 'unit-dist-lug', 'unit-ch-lug1', 1],
  ['usr-member', 'Chinedu Eze (Member)', 'member@aytest.local', '+2348030000008', 'unit-dist-gwa', 'unit-ch-gwa', 1],
  ['usr-incomplete', 'New User', 'newuser@aytest.local', '', '', null, 0],
];

for (const [id, name, email, phone, distId, chId, complete] of users) {
  push(
    `INSERT INTO user (id, name, email, email_verified, image, created_at, updated_at) VALUES (${sqlEsc(id)}, ${sqlEsc(name)}, ${sqlEsc(email)}, 1, NULL, ${now}, ${now});`,
  );
  push(
    `INSERT INTO profiles (user_id, full_name, phone, district_id, church_id, church_other, adult_confirmed, consent_version, consented_at, alerts_seen_at, pref_reminders, pref_new_events, pref_changes, pref_payments, created_at, updated_at) VALUES (${sqlEsc(id)}, ${sqlEsc(complete ? name : '')}, ${sqlEsc(phone)}, ${sqlEsc(distId)}, ${sqlEsc(chId)}, NULL, ${complete}, ${sqlEsc(complete ? '2026-12-29' : '')}, ${complete ? now : 0}, ${now - DAY_MS}, 1, 1, 1, 1, ${now}, ${now});`,
  );
}

const asgSeeds = [
  ['asg-1', 'unit-mission', 'usr-mission', 'mission_admin', 'AWNM AY Director'],
  ['asg-2', 'unit-zone-gwa', 'usr-zonal', 'zonal_leader', 'Gwagwalada Zonal Coordinator'],
  ['asg-3', 'unit-dist-gwa', 'usr-district', 'district_leader', 'District AY Leader'],
  ['asg-4', 'unit-ch-gwa', 'usr-church-a', 'church_leader', 'AY Leader'],
  ['asg-5', 'unit-ch-dag', 'usr-church-b', 'church_leader', 'AY Leader'],
  ['asg-6', 'unit-ch-lug1', 'usr-multi', 'church_leader', 'Church AY Leader'],
  ['asg-7', 'unit-dist-lug', 'usr-multi', 'district_leader', 'District AY Leader'],
];
for (const [id, unitId, userId, role, title] of asgSeeds) {
  push(
    `INSERT INTO assignments (id, unit_id, user_id, role, title, created_by, created_at, updated_at) VALUES (${sqlEsc(id)}, ${sqlEsc(unitId)}, ${sqlEsc(userId)}, ${sqlEsc(role)}, ${sqlEsc(title)}, 'usr-super', ${now}, ${now});`,
  );
}

// Pending invitation for testing invite flow
push(
  `INSERT INTO invitations (id, unit_id, email, role, title, token, expires_at, accepted_at, created_by, created_at, updated_at) VALUES ('invi-seed-1', 'unit-ch-kub1', 'invited.leader@aytest.local', 'church_leader', 'Kubwa AY Leader', 'inv-test-token-1234', ${now + 14 * DAY_MS}, NULL, 'usr-mission', ${now}, ${now});`,
);

// 4. Helper to insert Event Family + Event
function addEvent(ev) {
  push(
    `INSERT INTO event_families (id, code, slug, created_at, updated_at) VALUES (${sqlEsc(ev.familyId)}, ${sqlEsc(ev.code)}, ${sqlEsc(ev.slug)}, ${now}, ${now});`,
  );
  push(
    `INSERT INTO events (
      id, family_id, unit_id, title, category_id, description,
      start_at, end_at, all_day, timezone, online_only, venue, street, town, state, online_link,
      contact_name, contact_phone, flyer_key, recurrence_json, series_end_date, prev_event_id,
      status, hidden_reason, cancelled_reason, reminders_json, notify_members, notified_at,
      reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at, reg_series_opens_days,
      reg_fee_kobo, reg_hold_hours, reg_group_enabled, reg_group_max_size,
      bank_name, bank_account_name, bank_account_number, version, created_by, created_at, updated_at
    ) VALUES (
      ${sqlEsc(ev.id)}, ${sqlEsc(ev.familyId)}, ${sqlEsc(ev.unitId)}, ${sqlEsc(ev.title)}, ${sqlEsc(ev.categoryId)}, ${sqlEsc(ev.description)},
      ${ev.startAt}, ${ev.endAt}, ${ev.allDay ? 1 : 0}, ${sqlEsc(ev.timezone || 'Africa/Lagos')}, ${ev.onlineOnly ? 1 : 0},
      ${sqlEsc(ev.venue || '')}, ${sqlEsc(ev.street || '')}, ${sqlEsc(ev.town || '')}, ${sqlEsc(ev.state || 'FCT')}, ${sqlEsc(ev.onlineLink || '')},
      ${sqlEsc(ev.contactName || 'Ruth Okafor')}, ${sqlEsc(ev.contactPhone || '+2348030000005')}, NULL,
      ${sqlEsc(ev.recurrence ? JSON.stringify(ev.recurrence) : null)}, ${sqlEsc(ev.seriesEndDate || null)}, NULL,
      ${sqlEsc(ev.status || 'published')}, ${sqlEsc(ev.hiddenReason || null)}, ${sqlEsc(ev.cancelledReason || null)},
      ${sqlEsc(JSON.stringify(ev.reminders || ['1d', '1h']))}, 1, ${ev.status === 'draft' ? 'NULL' : now},
      ${ev.regEnabled ? 1 : 0}, ${sqlEsc(ev.regEligibility || 'public')}, ${sqlEsc(ev.regCapacity ?? null)},
      ${sqlEsc(ev.regOpensAt ?? null)}, ${sqlEsc(ev.regClosesAt ?? null)}, ${ev.regSeriesOpensDays ?? 7},
      ${ev.regFeeKobo ?? 0}, ${sqlEsc(ev.regHoldHours ?? null)}, ${ev.regGroupEnabled === false ? 0 : 1}, ${ev.regGroupMaxSize ?? 30},
      ${sqlEsc(ev.bankName || null)}, ${sqlEsc(ev.bankAccountName || null)}, ${sqlEsc(ev.bankAccountNumber || null)},
      1, ${sqlEsc(ev.createdBy || 'usr-church-a')}, ${now}, ${now}
    );`,
  );
}

// Event 1: Free Public Event (Church A, +4 days)
const eFreeStart = addDaysLagos(now, 4, 10, 0);
addEvent({
  id: 'ev-free-pub',
  familyId: 'fam-free-pub',
  code: 'FREE01',
  slug: 'pathfinder-investiture-day',
  unitId: 'unit-ch-gwa',
  title: 'Pathfinder Investiture Day',
  categoryId: 'cat-investiture',
  description: 'Annual Pathfinder and Adventurer investiture ceremony. Bring full uniform.\nMore info: https://example.org/investiture',
  startAt: eFreeStart,
  endAt: eFreeStart + 3 * HOUR_MS,
  venue: 'Gwagwalada Central SDA Church',
  street: 'Plot 14 Phase 2',
  town: 'Gwagwalada',
  state: 'FCT',
  regEnabled: true,
  regEligibility: 'public',
  regCapacity: 50,
  regFeeKobo: 0,
  regGroupEnabled: true,
});

// Event 2: Last-Place Capacity Race Test (District, +5 days, capacity 3, 2 already taken!)
const eLastStart = addDaysLagos(now, 5, 9, 0);
addEvent({
  id: 'ev-last-spot',
  familyId: 'fam-last-spot',
  code: 'LAST01',
  slug: 'district-leadership-clinic',
  unitId: 'unit-dist-gwa',
  title: 'District Leadership Clinic (1 Spot Left)',
  categoryId: 'cat-training',
  description: 'Capacity stress-test event. Starts with 2 of 3 places taken.',
  startAt: eLastStart,
  endAt: eLastStart + 5 * HOUR_MS,
  venue: 'Gwagwalada District Hall',
  town: 'Gwagwalada',
  state: 'FCT',
  contactName: 'Samuel Adeyemi',
  contactPhone: '+2348030000004',
  regEnabled: true,
  regEligibility: 'public',
  regCapacity: 3,
  regFeeKobo: 0,
  regGroupEnabled: true,
  createdBy: 'usr-district',
});

// Event 3: Paid Camp Meeting (Mission, +10 days, ₦2,500, 48h hold)
const ePaidStart = addDaysLagos(now, 10, 15, 0);
addEvent({
  id: 'ev-paid-camp',
  familyId: 'fam-paid-camp',
  code: 'CAMP26',
  slug: 'awnm-youth-camp-meeting',
  unitId: 'unit-mission',
  title: 'AWNM Youth Camp Meeting',
  categoryId: 'cat-camp-meeting',
  description: 'Mission-wide 3-day Youth Camp Meeting. Transfer fee using your exact reference.',
  startAt: ePaidStart,
  endAt: ePaidStart + 2 * DAY_MS + 4 * HOUR_MS,
  venue: 'Mission Camp Ground',
  street: 'Airport Road',
  town: 'Lugbe',
  state: 'FCT',
  contactName: 'Daniel Bello',
  contactPhone: '+2348030000002',
  regEnabled: true,
  regEligibility: 'public',
  regCapacity: 100,
  regFeeKobo: 250000, // ₦2,500
  regHoldHours: 48,
  regGroupEnabled: true,
  bankName: 'Zenith Bank',
  bankAccountName: 'AWNM Youth Ministries',
  bankAccountNumber: '1012345678',
  createdBy: 'usr-mission',
});

// Event 4: Weekly Saturday AY Series (Church A, started 2 Saturdays ago) with 1 moved + 1 cancelled exception
const seriesStart = satMs(-2, 16, 0);
const nextSat = satMs(0, 16, 0);
const nextSun = nextSat + DAY_MS - HOUR_MS; // Sunday 15:00
const satPlus1 = satMs(1, 16, 0);
const satPlus2 = satMs(2, 16, 0);
addEvent({
  id: 'ev-weekly-ay',
  familyId: 'fam-weekly-ay',
  code: 'AYWK01',
  slug: 'weekly-ay-programme',
  unitId: 'unit-ch-gwa',
  title: 'Weekly Saturday AY Programme',
  categoryId: 'cat-ay-programme',
  description: 'Every Sabbath afternoon at 4:00 pm — Bible study, singing, and youth outreach.',
  startAt: seriesStart,
  endAt: seriesStart + 2 * HOUR_MS,
  venue: 'Gwagwalada Central SDA Church',
  town: 'Gwagwalada',
  state: 'FCT',
  recurrence: { freq: 'weekly', interval: 1, weekdays: [6], endMode: 'never' },
  regEnabled: true,
  regEligibility: 'public',
  regCapacity: 40,
  regSeriesOpensDays: 30,
  regFeeKobo: 0,
});

// Exception A: Upcoming Saturday moved to Sunday 3-5pm at Youth Hall
push(
  `INSERT INTO exceptions (event_id, occurrence_key, cancelled, reason, start_at, end_at, all_day, venue, town, street, state, online_only, online_link, title, description, created_at, updated_at) VALUES ('ev-weekly-ay', ${sqlEsc(occKey(nextSat))}, 0, 'Moved for combined Sabbath', ${nextSun}, ${nextSun + 2 * HOUR_MS}, 0, 'Church Youth Annex', 'Gwagwalada', NULL, NULL, NULL, NULL, 'Weekly AY (Sunday Special)', NULL, ${now}, ${now});`,
);
// Exception B: Saturday +1 week cancelled
push(
  `INSERT INTO exceptions (event_id, occurrence_key, cancelled, reason, start_at, end_at, all_day, venue, town, street, state, online_only, online_link, title, description, created_at, updated_at) VALUES ('ev-weekly-ay', ${sqlEsc(occKey(satPlus1))}, 1, 'No AY this week: Zonal Rally', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ${now}, ${now});`,
);

// Event 5: District Clash Target on Saturday +1 week (16:00-18:00)
const eClashDist = satMs(1, 16, 0);
addEvent({
  id: 'ev-dist-rally',
  familyId: 'fam-dist-rally',
  code: 'CLSH01',
  slug: 'gwagwalada-district-rally',
  unitId: 'unit-dist-gwa',
  title: 'Gwagwalada District Youth Rally',
  categoryId: 'cat-evangelism',
  description: 'District rally used to verify clash detection when Church A schedules overlapping hours.',
  startAt: eClashDist,
  endAt: eClashDist + 2 * HOUR_MS,
  venue: 'District Pavilion',
  town: 'Gwagwalada',
  state: 'FCT',
  contactName: 'Samuel Adeyemi',
  contactPhone: '+2348030000004',
  regEnabled: false,
  createdBy: 'usr-district',
});

// Event 6: Church A Standalone on +8 days 14:00-17:00 (for Church B non-clash & Church A boundary test)
const eChurchASun = addDaysLagos(now, 8, 14, 0);
addEvent({
  id: 'ev-church-a-sun',
  familyId: 'fam-church-a-sun',
  code: 'CHUA01',
  slug: 'church-a-choir-rehearsal',
  unitId: 'unit-ch-gwa',
  title: 'Church A Youth Choir Rehearsal',
  categoryId: 'cat-other',
  description: 'Standalone Church A afternoon rehearsal (2:00-5:00 pm).',
  startAt: eChurchASun,
  endAt: eChurchASun + 3 * HOUR_MS,
  venue: 'Gwagwalada Central Sanctuary',
  town: 'Gwagwalada',
  state: 'FCT',
  regEnabled: false,
});

// Event 7: Members-only Online Event (Zone, +3 days)
const eMemOnly = addDaysLagos(now, 3, 19, 0);
addEvent({
  id: 'ev-mem-only',
  familyId: 'fam-mem-only',
  code: 'MEMB01',
  slug: 'zonal-prayer-vigil',
  unitId: 'unit-zone-gwa',
  title: 'Zonal Online Week of Prayer',
  categoryId: 'cat-week-of-prayer',
  description: 'Members-only registration test (online only).',
  startAt: eMemOnly,
  endAt: eMemOnly + 2 * HOUR_MS,
  onlineOnly: true,
  onlineLink: 'https://meet.example.org/awnm-prayer',
  contactName: 'Grace Musa',
  contactPhone: '+2348030000003',
  regEnabled: true,
  regEligibility: 'members',
  regFeeKobo: 0,
  createdBy: 'usr-zonal',
});

// Event 8: Leaders-only Event (Mission, +7 days)
const eLdrOnly = addDaysLagos(now, 7, 10, 0);
addEvent({
  id: 'ev-ldr-only',
  familyId: 'fam-ldr-only',
  code: 'LEDR01',
  slug: 'mission-executive-council',
  unitId: 'unit-mission',
  title: 'Mission AY Leaders Council',
  categoryId: 'cat-leaders-meeting',
  description: 'Leaders-only registration test.',
  startAt: eLdrOnly,
  endAt: eLdrOnly + 4 * HOUR_MS,
  venue: 'Mission Conference Room',
  town: 'Abuja',
  state: 'FCT',
  contactName: 'Daniel Bello',
  contactPhone: '+2348030000002',
  regEnabled: true,
  regEligibility: 'leaders',
  regFeeKobo: 0,
  createdBy: 'usr-mission',
});

// Event 9: All-Day Event (Union, +12 days)
const eAllDay = addDaysLagos(now, 12, 0, 0);
addEvent({
  id: 'ev-allday',
  familyId: 'fam-allday',
  code: 'ALLD01',
  slug: 'global-youth-day-outreach',
  unitId: 'unit-union',
  title: 'Global Youth Day',
  categoryId: 'cat-special-sabbath',
  description: 'All-day union-wide community outreach.',
  startAt: eAllDay,
  endAt: eAllDay + DAY_MS,
  allDay: true,
  venue: 'Across All Churches',
  town: 'Abuja',
  state: 'FCT',
  contactName: 'Daniel Bello',
  contactPhone: '+2348030000002',
  createdBy: 'usr-mission',
});

// Event 10: Custom Timezone Event (GC, +15 days, America/New_York)
const eGcStart = addDaysLagos(now, 15, 18, 0);
addEvent({
  id: 'ev-gc-tz',
  familyId: 'fam-gc-tz',
  code: 'GCTZ01',
  slug: 'gc-youth-townhall',
  unitId: 'unit-gc',
  title: 'GC Global Youth Townhall',
  categoryId: 'cat-convention',
  description: 'Broadcast from Maryland (America/New_York) showing dual time zones.',
  startAt: eGcStart,
  endAt: eGcStart + 2 * HOUR_MS,
  timezone: 'America/New_York',
  onlineOnly: true,
  onlineLink: 'https://youtube.com/live/example',
  state: 'Outside Nigeria',
  contactName: 'Daniel Bello',
  contactPhone: '+2348030000002',
  createdBy: 'usr-mission',
});

// Event 11: Draft, Hidden, Cancelled, and Orphaned-Unit Events
const eMisc = addDaysLagos(now, 6, 11, 0);
addEvent({
  id: 'ev-draft',
  familyId: 'fam-draft',
  code: 'DRFT01',
  slug: 'youth-sports-draft',
  unitId: 'unit-ch-gwa',
  title: 'Youth Sports Day (Draft)',
  categoryId: 'cat-sports-social',
  description: 'Unpublished draft for Church A leader.',
  startAt: eMisc,
  endAt: eMisc + 4 * HOUR_MS,
  venue: 'Town Stadium',
  town: 'Gwagwalada',
  state: 'FCT',
  status: 'draft',
});

addEvent({
  id: 'ev-hidden',
  familyId: 'fam-hidden',
  code: 'HIDN01',
  slug: 'hidden-retreat-test',
  unitId: 'unit-ch-dag',
  title: 'Dagiri Youth Retreat (Hidden)',
  categoryId: 'cat-retreat',
  description: 'Hidden by Mission admin for venue confirmation.',
  startAt: eMisc + DAY_MS,
  endAt: eMisc + DAY_MS + 3 * HOUR_MS,
  venue: 'Dagiri Hall',
  town: 'Gwagwalada',
  state: 'FCT',
  status: 'hidden',
  hiddenReason: 'Venue confirmation pending',
  createdBy: 'usr-church-b',
});

addEvent({
  id: 'ev-cancelled',
  familyId: 'fam-cancelled',
  code: 'CANC01',
  slug: 'lugbe-cancelled-summit',
  unitId: 'unit-dist-lug',
  title: 'Lugbe Youth Summit',
  categoryId: 'cat-convention',
  description: 'Cancelled event still visible with label.',
  startAt: eMisc + 2 * DAY_MS,
  endAt: eMisc + 2 * DAY_MS + 3 * HOUR_MS,
  venue: 'Lugbe Civic Centre',
  town: 'Lugbe',
  state: 'FCT',
  status: 'cancelled',
  cancelledReason: 'Postponed until next quarter',
  contactName: 'Esther Yakubu',
  contactPhone: '+2348030000007',
  createdBy: 'usr-multi',
});

addEvent({
  id: 'ev-orphan',
  familyId: 'fam-orphan',
  code: 'ORPH01',
  slug: 'zuba-youth-fellowship',
  unitId: 'unit-ch-orphan',
  title: 'Zuba Orphaned-Unit Fellowship',
  categoryId: 'cat-ay-programme',
  description: 'Published for Zuba SDA Church (no active leader) so Mission Admin can test orphaned-unit access.',
  startAt: eMisc + 3 * DAY_MS,
  endAt: eMisc + 3 * DAY_MS + 2 * HOUR_MS,
  venue: 'Zuba SDA Church',
  town: 'Zuba',
  state: 'FCT',
  regEnabled: true,
  regFeeKobo: 0,
  createdBy: 'usr-mission',
});

// Event 12: Old Past Events (> 90 days ago, excluded from catalogue, visible via "Include past")
const oldPast1 = addDaysLagos(now, -120, 10, 0);
addEvent({
  id: 'ev-past-old',
  familyId: 'fam-past-old',
  code: 'PAST01',
  slug: 'last-year-camporee',
  unitId: 'unit-mission',
  title: 'Historical Mission Camporee (120d ago)',
  categoryId: 'cat-camporee',
  description: 'Older than 90 days; loads only when "Include past" is checked.',
  startAt: oldPast1,
  endAt: oldPast1 + 2 * DAY_MS,
  venue: 'Abuja Stadium',
  town: 'Abuja',
  state: 'FCT',
  contactName: 'Daniel Bello',
  contactPhone: '+2348030000002',
  createdBy: 'usr-mission',
});

// 5. Seed Submissions & Attendees
const yr = new Date(ePaidStart).getUTCFullYear().toString().slice(-2);

// 2 confirmed spots on ev-last-spot (leaving 1 spot!)
push(
  `INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, consent_version, consented_at, created_at, updated_at) VALUES ('sub-last-1', 'ev-last-spot', 'single', NULL, 'seed-idem-last-1', 'AY${yr}-LAST01', 0, 'guest1@aytest.local', '+2348091111111', 'Dagiri SDA Church', 'confirmed', 0, 0, '2026-12-29', ${now}, ${now}, ${now});`,
);
push(
  `INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-last-1', 'sub-last-1', 'AY${yr}-LAST01', 'Tunde Bakare', 'tunde bakare', 'male', 'young_adult', 0, '+2348091111111', ${now}, ${now});`,
);
push(
  `INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-last-2', 'sub-last-1', 'AY${yr}-LAST02', 'Amina Yusuf', 'amina yusuf', 'female', 'ambassador', 0, '+2348092222222', ${now}, ${now});`,
);

// Paid Event Submissions (Pending, Proof Submitted with duplicate txRef, Expired)
// A) Member Pending Payment (for uploading proof / checking countdown)
push(
  `INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, hold_expires_at, consent_version, consented_at, created_at, updated_at) VALUES ('sub-paid-pend', 'ev-paid-camp', 'single', 'usr-member', 'seed-idem-pend', 'AY${yr}-PEND01', 0, 'member@aytest.local', '+2348030000008', 'Gwagwalada Central SDA Church', 'pending_payment', 250000, 250000, ${now + 36 * HOUR_MS}, '2026-12-29', ${now}, ${now}, ${now});`,
);
push(
  `INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-paid-pend', 'sub-paid-pend', 'AY${yr}-PEND01', 'Chinedu Eze', 'chinedu eze', 'male', 'young_adult', 0, '+2348030000008', ${now}, ${now});`,
);

// B) Two Proof Submitted rows sharing tx_ref 'NIP-99887766' -> triggers duplicate txRef warning in Manage!
push(
  `INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, sender_name, tx_ref, consent_version, consented_at, created_at, updated_at) VALUES ('sub-paid-proof1', 'ev-paid-camp', 'single', NULL, 'seed-idem-proof1', 'AY${yr}-PRUF01', 0, 'guest2@aytest.local', '+2348093333333', 'Lugbe Phase 1 SDA Church', 'proof_submitted', 250000, 250000, 'Kelechi Nwosu', 'NIP-99887766', '2026-12-29', ${now}, ${now}, ${now});`,
);
push(
  `INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-paid-proof1', 'sub-paid-proof1', 'AY${yr}-PRUF01', 'Kelechi Nwosu', 'kelechi nwosu', 'male', 'young_adult', 0, '+2348093333333', ${now}, ${now});`,
);

push(
  `INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, sender_name, tx_ref, consent_version, consented_at, created_at, updated_at) VALUES ('sub-paid-proof2', 'ev-paid-camp', 'single', NULL, 'seed-idem-proof2', 'AY${yr}-PRUF02', 0, 'guest3@aytest.local', '+2348094444444', 'Kubwa Phase 4 SDA Church', 'proof_submitted', 250000, 250000, 'Maryam Danjuma', 'NIP-99887766', '2026-12-29', ${now}, ${now}, ${now});`,
);
push(
  `INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-paid-proof2', 'sub-paid-proof2', 'AY${yr}-PRUF02', 'Maryam Danjuma', 'maryam danjuma', 'female', 'ambassador', 0, '+2348094444444', ${now}, ${now});`,
);

// C) Expired Hold (hold_expires_at in the past -> cannot upload proof, can be reinstated)
push(
  `INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, hold_expires_at, consent_version, consented_at, created_at, updated_at) VALUES ('sub-paid-exp', 'ev-paid-camp', 'single', NULL, 'seed-idem-exp', 'AY${yr}-EXPR01', 0, 'expired@aytest.local', '+2348095555555', 'Zuba SDA Church', 'pending_payment', 250000, 250000, ${now - 2 * HOUR_MS}, '2026-12-29', ${now}, ${now - 50 * HOUR_MS}, ${now - 50 * HOUR_MS});`,
);
push(
  `INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-paid-exp', 'sub-paid-exp', 'AY${yr}-EXPR01', 'Johnbull Ojo', 'johnbull ojo', 'male', 'young_adult', 0, '+2348095555555', ${now - 50 * HOUR_MS}, ${now - 50 * HOUR_MS});`,
);

// D) Series live registration on satPlus2 (tests series cancellation notice + split blocking)
const yrSeries = new Date(satPlus2).getUTCFullYear().toString().slice(-2);
push(
  `INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, consent_version, consented_at, created_at, updated_at) VALUES ('sub-series-1', 'ev-weekly-ay', ${sqlEsc(occKey(satPlus2))}, 'usr-member', 'seed-idem-ser1', 'AY${yrSeries}-SERS01', 0, 'member@aytest.local', '+2348030000008', 'Gwagwalada Central SDA Church', 'confirmed', 0, 0, '2026-12-29', ${now}, ${now}, ${now});`,
);
push(
  `INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-series-1', 'sub-series-1', 'AY${yrSeries}-SERS01', 'Chinedu Eze', 'chinedu eze', 'male', 'young_adult', 0, '+2348030000008', ${now}, ${now});`,
);

// E) Orphaned church registration (Mission Admin can manage + logs audit)
push(
  `INSERT INTO submissions (id, event_id, occurrence_key, user_id, idempotency_key, payment_ref, is_group, email, phone, church_label, status, fee_kobo, total_due_kobo, consent_version, consented_at, created_at, updated_at) VALUES ('sub-orphan-1', 'ev-orphan', 'single', NULL, 'seed-idem-orph', 'AY${yr}-ORPH01', 0, 'zuba.guest@aytest.local', '+2348096666666', 'Zuba SDA Church', 'confirmed', 0, 0, '2026-12-29', ${now}, ${now}, ${now});`,
);
push(
  `INSERT INTO attendees (id, submission_id, number, name, normalised_name, gender, age_group, under_18, phone, created_at, updated_at) VALUES ('att-orphan-1', 'sub-orphan-1', 'AY${yr}-ORPH01', 'Sadiq Musa', 'sadiq musa', 'male', 'young_adult', 0, '+2348096666666', ${now}, ${now});`,
);

// 6. Seed Notifications & Audit Log
push(
  `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at) VALUES ('notif-1', 'unit_feed', 'unit-ch-gwa', 'new_event', 'New event: Pathfinder Investiture Day', 'Annual Pathfinder and Adventurer investiture ceremony.', '/e/pathfinder-investiture-day-FREE01', ${now - 2 * HOUR_MS});`,
);
push(
  `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at) VALUES ('notif-2', 'unit_leaders', 'unit-mission', 'proof_submitted', 'Payment proof submitted', 'Kelechi Nwosu uploaded proof for AWNM Youth Camp Meeting.', '/manage/events/ev-paid-camp/registrations', ${now - HOUR_MS});`,
);
push(
  `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at) VALUES ('aud-1', 'usr-super', 'superadmin@aytest.local', 'seed_initialized', 'system', 'local', 'Reset and seeded local test dataset', ${now});`,
);

push('PRAGMA foreign_keys = ON;');

mkdirSync('scripts', { recursive: true });
const sqlOutPath = join('scripts', 'seed-local.sql');
writeFileSync(sqlOutPath, rows.join('\n') + '\n', 'utf8');
console.log(`Generated ${sqlOutPath}`);

// Reset local Wrangler state (D1, Durable Objects, KV) so CatalogueDO rebuilds cleanly
console.log('Clearing .wrangler/state/v3...');
rmSync(join('.wrangler', 'state', 'v3'), { recursive: true, force: true });

console.log('Applying D1 migrations...');
execSync('npx wrangler d1 migrations apply ay-events-db --local', { stdio: 'inherit' });

console.log('Executing seed-local.sql...');
execSync(`npx wrangler d1 execute ay-events-db --local --file=${sqlOutPath}`, { stdio: 'inherit' });

console.log('\nDone! Key seeded test metadata:');
console.log(`- Paid Camp Meeting reg number (Member pending): AY${yr}-PEND01 (contact: member@aytest.local or +2348030000008)`);
console.log(`- Paid Camp Meeting expired reg number: AY${yr}-EXPR01 (contact: expired@aytest.local or +2348095555555)`);
console.log(`- Weekly AY moved occurrence key: ${occKey(nextSat)} -> moved to ${dateKey(nextSun)}`);
console.log(`- Weekly AY cancelled occurrence key: ${occKey(satPlus1)}`);
console.log(`- Weekly AY registered occurrence key: ${occKey(satPlus2)} (AY${yrSeries}-SERS01)`);