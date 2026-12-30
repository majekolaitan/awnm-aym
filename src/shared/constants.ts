import type { AgeGroup, ReminderOffset, UnitLevel } from './types';

export const APP_TIMEZONE = 'Africa/Lagos';
export const CONSENT_VERSION = '2026-12-29';

export const MAX_EXPAND_DAYS = 186;
export const CLASH_LOOKAHEAD_DAYS = 180;
export const MAX_EVENT_DURATION_DAYS = 31;
export const MAX_SERIES_COUNT = 520;
export const MAX_FEE_NAIRA = 1_000_000;
export const MAX_FEE_KOBO = MAX_FEE_NAIRA * 100;
export const MAX_GROUP_SIZE = 50;
export const DEFAULT_GROUP_SIZE = 30;
export const DEFAULT_HOLD_HOURS = 48;
export const MAX_HOLD_HOURS = 168;
export const DEFAULT_SERIES_OPENS_DAYS = 7;
export const MAX_SERIES_OPENS_DAYS = 60;

export const MAX_FLYER_BYTES = 200 * 1024;
export const MAX_FLYER_DIMENSION = 1200;
export const MAX_RECEIPT_IMAGE_BYTES = 200 * 1024;
export const MAX_RECEIPT_PDF_BYTES = 500 * 1024;

export const KV_TOTAL_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GB
export const KV_RECEIPT_STOP_BYTES = 900 * 1024 * 1024; // 900 MB
export const KV_FLYER_STOP_BYTES = 950 * 1024 * 1024; // 950 MB
export const CATALOGUE_GZIP_LIMIT_BYTES = 150 * 1024; // 150 KB

export const EMAIL_LIMIT_CODES = 300;
export const EMAIL_LIMIT_TRANSACTIONAL = 250;
export const EMAIL_LIMIT_OTHER = 200;
export const EMAIL_DROP_AFTER_MS = 72 * 60 * 60 * 1000;

export const TOKEN_EXPIRY_AFTER_EVENT_DAYS = 90;
export const INVITATION_VALID_DAYS = 14;
export const RECEIPT_RETENTION_DAYS = 90;
export const ATTENDEE_ANONYMISE_DAYS = 365;
export const NOTIFICATION_RETENTION_DAYS = 90;
export const AUDIT_RETENTION_DAYS = 730; // 24 months
export const FLYER_RETENTION_DAYS = 365;
export const AGENDA_BATCH_DAYS = 60;

export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 32 chars, no I/L/O/U

export const UNIT_LEVEL_ORDER: Record<UnitLevel, number> = {
  gc: 0,
  division: 1,
  union: 2,
  mission: 3,
  zone: 4,
  district: 5,
  church: 6,
};

export const UNIT_LEVEL_LABELS: Record<UnitLevel, string> = {
  gc: 'General Conference',
  division: 'Division',
  union: 'Union',
  mission: 'Mission',
  zone: 'Zone',
  district: 'District',
  church: 'Local Church',
};

export const CATEGORY_PALETTE = [
  '#1D4ED8',
  '#15803D',
  '#7C3AED',
  '#B45309',
  '#4D7C0F',
  '#0F766E',
  '#0369A1',
  '#BE123C',
  '#6D28D9',
  '#A16207',
  '#C2410C',
  '#047857',
  '#4B5563',
] as const;

export const SEED_CATEGORIES = [
  { id: 'cat-ay-programme', name: 'AY Programme', colour: '#1D4ED8', sortOrder: 1 },
  { id: 'cat-camp-meeting', name: 'Camp Meeting', colour: '#15803D', sortOrder: 2 },
  { id: 'cat-retreat', name: 'Retreat', colour: '#7C3AED', sortOrder: 3 },
  { id: 'cat-convention', name: 'Convention/Congress', colour: '#B45309', sortOrder: 4 },
  { id: 'cat-camporee', name: 'Camporee', colour: '#4D7C0F', sortOrder: 5 },
  { id: 'cat-leaders-meeting', name: "Leaders' Meeting", colour: '#0F766E', sortOrder: 6 },
  { id: 'cat-training', name: 'Training', colour: '#0369A1', sortOrder: 7 },
  { id: 'cat-evangelism', name: 'Evangelism & Outreach', colour: '#BE123C', sortOrder: 8 },
  { id: 'cat-week-of-prayer', name: 'Week of Prayer', colour: '#6D28D9', sortOrder: 9 },
  { id: 'cat-special-sabbath', name: 'Special Sabbath', colour: '#A16207', sortOrder: 10 },
  { id: 'cat-investiture', name: 'Investiture', colour: '#C2410C', sortOrder: 11 },
  { id: 'cat-sports-social', name: 'Sports & Social', colour: '#047857', sortOrder: 12 },
  { id: 'cat-other', name: 'Other', colour: '#4B5563', sortOrder: 13 },
] as const;

export const NIGERIAN_STATES = [
  'Abia',
  'Adamawa',
  'Akwa Ibom',
  'Anambra',
  'Bauchi',
  'Bayelsa',
  'Benue',
  'Borno',
  'Cross River',
  'Delta',
  'Ebonyi',
  'Edo',
  'Ekiti',
  'Enugu',
  'FCT',
  'Gombe',
  'Imo',
  'Jigawa',
  'Kaduna',
  'Kano',
  'Katsina',
  'Kebbi',
  'Kogi',
  'Kwara',
  'Lagos',
  'Nasarawa',
  'Niger',
  'Ogun',
  'Ondo',
  'Osun',
  'Oyo',
  'Plateau',
  'Rivers',
  'Sokoto',
  'Taraba',
  'Yobe',
  'Zamfara',
  'Outside Nigeria',
] as const;

export const AGE_GROUP_LABELS: Record<AgeGroup, string> = {
  adventurer: 'Adventurer (6–9)',
  pathfinder: 'Pathfinder (10–15)',
  ambassador: 'Ambassador (16–21)',
  young_adult: 'Young Adult (22+)',
  other: 'Other',
};

export const REMINDER_OPTIONS: ReadonlyArray<{ value: ReminderOffset; label: string; ms: number }> = [
  { value: '7d', label: '7 days before', ms: 7 * 24 * 60 * 60 * 1000 },
  { value: '1d', label: '1 day before', ms: 24 * 60 * 60 * 1000 },
  { value: '3h', label: '3 hours before', ms: 3 * 60 * 60 * 1000 },
  { value: '1h', label: '1 hour before', ms: 60 * 60 * 1000 },
];

export const DEFAULT_REMINDERS: ReminderOffset[] = ['1d', '1h'];

export const CONSENT_TEXT_ADULT =
  'I consent to Adventist Youth Ministries using these details, which may show my religious affiliation, to manage my account and event registration.';

export const CONSENT_TEXT_GUARDIAN =
  "I am this child's parent or legal guardian, and I consent to these details being used to register them.";

export const CONSENT_TEXT_GROUP =
  "Everyone I am listing has agreed, and I have each child's guardian's permission.";

export const PROOF_WARNING_TEXT =
  'Check the bank statement before confirming. A receipt or alert screenshot alone is not proof.';

export const CALENDAR_EXPORT_NOTICE =
  'Later changes will not update your calendar. Tap Remind me to be told.';

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const WEEKDAY_FULL = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
