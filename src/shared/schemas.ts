import * as v from 'valibot';
import {
  CATEGORY_PALETTE,
  DEFAULT_GROUP_SIZE,
  DEFAULT_SERIES_OPENS_DAYS,
  MAX_FEE_NAIRA,
  MAX_GROUP_SIZE,
  MAX_HOLD_HOURS,
  MAX_SERIES_COUNT,
  MAX_SERIES_OPENS_DAYS,
  NIGERIAN_STATES,
} from './constants';

const nonEmptyTrimmed = (min: number, max: number, label: string) =>
  v.pipe(
    v.string(),
    v.trim(),
    v.minLength(min, `${label} must be at least ${min} characters.`),
    v.maxLength(max, `${label} must be ${max} characters or fewer.`),
  );

export const emailSchema = v.pipe(
  v.string(),
  v.trim(),
  v.toLowerCase(),
  v.email('Enter a valid email address.'),
  v.maxLength(160, 'Email address is too long.'),
);

export const phoneInputSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(7, 'Enter a valid phone number.'),
  v.maxLength(24, 'Phone number is too long.'),
);

export const bankAccountSchema = v.object({
  bankName: nonEmptyTrimmed(2, 80, 'Bank name'),
  accountName: nonEmptyTrimmed(2, 100, 'Account name'),
  accountNumber: v.pipe(
    v.string(),
    v.trim(),
    v.regex(/^\d{10}$/, 'Account number must be exactly 10 digits.'),
  ),
});

export const recurrenceRuleSchema = v.pipe(
  v.object({
    freq: v.picklist(['daily', 'weekly', 'monthly_date', 'monthly_nth']),
    interval: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(30)),
    weekdays: v.optional(v.array(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)))),
    dayOfMonth: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(31))),
    nth: v.optional(v.picklist([1, 2, 3, 4, -1])),
    weekday: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6))),
    endMode: v.picklist(['never', 'until_date', 'count']),
    untilDate: v.optional(v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date.'))),
    count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_SERIES_COUNT))),
  }),
  v.check(
    (rule) =>
      rule.freq === 'daily'
        ? rule.interval <= 30
        : rule.freq === 'weekly'
          ? rule.interval <= 4
          : rule.interval <= 12,
    'Interval exceeds the maximum for this repeat pattern.',
  ),
  v.check(
    (rule) => !rule.weekdays || new Set(rule.weekdays).size === rule.weekdays.length,
    'Duplicate weekdays are not allowed.',
  ),
);

export const flyerKeySchema = v.pipe(
  v.string(),
  v.trim(),
  v.maxLength(120, 'Invalid flyer key.'),
  v.regex(/^flyer\/[A-Za-z0-9_-]+\.jpg$/, 'Invalid flyer key.'),
);

export const reminderOffsetSchema = v.picklist(['7d', '1d', '3h', '1h']);

export const registrationConfigInputSchema = v.object({
  enabled: v.boolean(),
  eligibility: v.picklist(['public', 'members', 'leaders']),
  capacity: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100000))),
  opensAt: v.nullable(v.number()),
  closesAt: v.nullable(v.number()),
  seriesOpensDaysBefore: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_SERIES_OPENS_DAYS)),
    DEFAULT_SERIES_OPENS_DAYS,
  ),
  feeNaira: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_FEE_NAIRA)),
  holdHours: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_HOLD_HOURS))),
  groupEnabled: v.boolean(),
  groupMaxSize: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_GROUP_SIZE)),
    DEFAULT_GROUP_SIZE,
  ),
});

export const eventWriteSchema = v.object({
  unitId: nonEmptyTrimmed(1, 80, 'Organising unit'),
  title: nonEmptyTrimmed(3, 100, 'Title'),
  categoryId: nonEmptyTrimmed(1, 80, 'Category'),
  description: v.pipe(v.string(), v.maxLength(5000, 'Description must be 5,000 characters or fewer.')),
  startAt: v.number(),
  endAt: v.number(),
  allDay: v.boolean(),
  timezone: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  onlineOnly: v.boolean(),
  venue: v.pipe(v.string(), v.trim(), v.maxLength(120, 'Venue must be 120 characters or fewer.')),
  street: v.pipe(v.string(), v.trim(), v.maxLength(200, 'Street must be 200 characters or fewer.')),
  town: v.pipe(v.string(), v.trim(), v.maxLength(60, 'Town must be 60 characters or fewer.')),
  state: v.picklist(NIGERIAN_STATES),
  onlineLink: v.pipe(v.string(), v.trim(), v.maxLength(500)),
  contactName: nonEmptyTrimmed(2, 100, 'Contact name'),
  contactPhone: phoneInputSchema,
  flyerKey: v.nullable(flyerKeySchema),
  recurrence: v.nullable(recurrenceRuleSchema),
  reminders: v.array(reminderOffsetSchema),
  notifyMembers: v.boolean(),
  status: v.picklist(['draft', 'published']),
  registration: registrationConfigInputSchema,
  bank: v.nullable(bankAccountSchema),
  clashOverride: v.optional(v.boolean()),
  version: v.optional(v.number()),
});

export const eventExceptionWriteSchema = v.object({
  occurrenceKey: nonEmptyTrimmed(1, 32, 'Occurrence'),
  cancelled: v.boolean(),
  reason: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(300))),
  startAt: v.nullable(v.number()),
  endAt: v.nullable(v.number()),
  allDay: v.nullable(v.boolean()),
  venue: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120))),
  town: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(60))),
  street: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(200))),
  state: v.nullable(v.picklist(NIGERIAN_STATES)),
  onlineOnly: v.nullable(v.boolean()),
  onlineLink: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(500))),
  title: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(100))),
  description: v.nullable(v.pipe(v.string(), v.maxLength(5000))),
  clashOverride: v.optional(v.boolean()),
});

export const profileWriteSchema = v.object({
  fullName: nonEmptyTrimmed(2, 100, 'Full name'),
  phone: phoneInputSchema,
  districtId: nonEmptyTrimmed(1, 80, 'District'),
  churchId: v.nullable(v.string()),
  churchOther: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120))),
  adultConfirmed: v.optional(v.boolean()),
  privacyConsent: v.optional(v.boolean()),
});

export const notificationPrefsSchema = v.object({
  reminders: v.boolean(),
  newEvents: v.boolean(),
  changes: v.boolean(),
  payments: v.boolean(),
});

export const attendeeInputSchema = v.object({
  name: nonEmptyTrimmed(2, 100, 'Name'),
  gender: v.picklist(['male', 'female']),
  ageGroup: v.picklist(['adventurer', 'pathfinder', 'ambassador', 'young_adult', 'other']),
  under18: v.boolean(),
  phone: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(24))),
  guardianName: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(100))),
  guardianPhone: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(24))),
  guardianConsent: v.optional(v.boolean()),
});

export const registrationSubmitSchema = v.object({
  occurrenceKey: nonEmptyTrimmed(1, 32, 'Occurrence'),
  mode: v.picklist(['self', 'guest', 'group']),
  email: v.optional(v.union([emailSchema, v.literal('')])),
  phone: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(24))),
  churchLabel: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(120))),
  attendees: v.pipe(
    v.array(attendeeInputSchema),
    v.minLength(1, 'Add at least one attendee.'),
    v.maxLength(MAX_GROUP_SIZE, `A group can have at most ${MAX_GROUP_SIZE} people.`),
  ),
  privacyConsent: v.literal(true, 'Tick the privacy consent box to register.'),
  groupConsent: v.optional(v.boolean()),
  turnstileToken: v.optional(v.string()),
});

export const findTicketSchema = v.object({
  number: v.pipe(
    v.string(),
    v.trim(),
    v.toUpperCase(),
    v.regex(/^(AY|GRP)\d{2}-[0-9A-HJKMNP-TV-Z]{6}$/, 'Enter a valid registration number (e.g. AY27-7K3M9Q).'),
  ),
  contact: nonEmptyTrimmed(5, 160, 'Phone number or email'),
  turnstileToken: v.optional(v.string()),
});

export const proofSubmitMetaSchema = v.object({
  senderName: nonEmptyTrimmed(2, 120, "Sender's account name"),
  txRef: v.pipe(v.string(), v.trim(), v.maxLength(120)),
});

export const leaderInviteSchema = v.object({
  unitId: nonEmptyTrimmed(1, 80, 'Unit'),
  role: v.picklist(['church_leader', 'district_leader', 'zonal_leader', 'mission_admin']),
  email: emailSchema,
  title: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(80))),
});

export const unitWriteSchema = v.object({
  level: v.picklist(['gc', 'division', 'union', 'mission', 'zone', 'district', 'church']),
  name: nonEmptyTrimmed(2, 120, 'Unit name'),
  parentId: v.nullable(v.string()),
  active: v.boolean(),
});

export const categoryWriteSchema = v.object({
  name: nonEmptyTrimmed(2, 60, 'Category name'),
  colour: v.picklist(CATEGORY_PALETTE),
  active: v.boolean(),
  sortOrder: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(999))),
});

export const followSchema = v.object({
  familyId: nonEmptyTrimmed(1, 80, 'Event'),
  deviceId: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(80))),
});

export const pushSubSchema = v.object({
  endpoint: v.pipe(v.string(), v.url('Invalid push endpoint.'), v.maxLength(1000)),
  keys: v.object({
    p256dh: nonEmptyTrimmed(10, 300, 'p256dh key'),
    auth: nonEmptyTrimmed(8, 200, 'auth key'),
  }),
  deviceId: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(80))),
});

export const emailOtpRequestSchema = v.object({
  email: emailSchema,
  turnstileToken: nonEmptyTrimmed(1, 2048, 'Verification check'),
});
