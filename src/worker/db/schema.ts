import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

// Better Auth tables
export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
});

export const rateLimit = sqliteTable('rate_limit', {
  id: text('id').primaryKey(),
  key: text('key'),
  count: integer('count'),
  lastRequest: integer('last_request'),
});

// App rate limiting (per email/IP with generous NAT limits)
export const appRateLimits = sqliteTable('app_rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  windowStart: integer('window_start').notNull(),
});

// Organisation hierarchy
export const units = sqliteTable(
  'units',
  {
    id: text('id').primaryKey(),
    level: text('level').notNull(),
    name: text('name').notNull(),
    parentId: text('parent_id'),
    bankName: text('bank_name'),
    accountName: text('account_name'),
    accountNumber: text('account_number'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_units_parent').on(table.parentId),
    index('idx_units_level').on(table.level),
  ],
);

export const profiles = sqliteTable('profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  fullName: text('full_name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  districtId: text('district_id').notNull().default(''),
  churchId: text('church_id'),
  churchOther: text('church_other'),
  adultConfirmed: integer('adult_confirmed', { mode: 'boolean' }).notNull().default(false),
  consentVersion: text('consent_version').notNull().default(''),
  consentedAt: integer('consented_at').notNull().default(0),
  alertsSeenAt: integer('alerts_seen_at').notNull().default(0),
  prefReminders: integer('pref_reminders', { mode: 'boolean' }).notNull().default(true),
  prefNewEvents: integer('pref_new_events', { mode: 'boolean' }).notNull().default(true),
  prefChanges: integer('pref_changes', { mode: 'boolean' }).notNull().default(true),
  prefPayments: integer('pref_payments', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const assignments = sqliteTable(
  'assignments',
  {
    id: text('id').primaryKey(),
    unitId: text('unit_id')
      .notNull()
      .references(() => units.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    title: text('title'),
    createdBy: text('created_by'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_assignments_user').on(table.userId),
    index('idx_assignments_unit').on(table.unitId),
  ],
);

export const invitations = sqliteTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    unitId: text('unit_id')
      .notNull()
      .references(() => units.id),
    email: text('email').notNull(),
    role: text('role').notNull(),
    title: text('title'),
    token: text('token').notNull().unique(),
    expiresAt: integer('expires_at').notNull(),
    acceptedAt: integer('accepted_at'),
    createdBy: text('created_by'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_invitations_email').on(table.email)],
);

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  colour: text('colour').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const eventFamilies = sqliteTable('event_families', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  slug: text('slug').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => eventFamilies.id),
    unitId: text('unit_id')
      .notNull()
      .references(() => units.id),
    title: text('title').notNull(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    description: text('description').notNull().default(''),
    startAt: integer('start_at').notNull(),
    endAt: integer('end_at').notNull(),
    allDay: integer('all_day', { mode: 'boolean' }).notNull().default(false),
    timezone: text('timezone').notNull().default('Africa/Lagos'),
    onlineOnly: integer('online_only', { mode: 'boolean' }).notNull().default(false),
    venue: text('venue').notNull().default(''),
    street: text('street').notNull().default(''),
    town: text('town').notNull().default(''),
    state: text('state').notNull().default('FCT'),
    onlineLink: text('online_link').notNull().default(''),
    contactName: text('contact_name').notNull(),
    contactPhone: text('contact_phone').notNull(),
    flyerKey: text('flyer_key'),
    recurrenceJson: text('recurrence_json'),
    seriesEndDate: text('series_end_date'),
    prevEventId: text('prev_event_id'),
    status: text('status').notNull().default('draft'),
    hiddenReason: text('hidden_reason'),
    cancelledReason: text('cancelled_reason'),
    remindersJson: text('reminders_json').notNull().default('["1d","1h"]'),
    notifyMembers: integer('notify_members', { mode: 'boolean' }).notNull().default(true),
    notifiedAt: integer('notified_at'),
    regEnabled: integer('reg_enabled', { mode: 'boolean' }).notNull().default(false),
    regEligibility: text('reg_eligibility').notNull().default('public'),
    regCapacity: integer('reg_capacity'),
    regOpensAt: integer('reg_opens_at'),
    regClosesAt: integer('reg_closes_at'),
    regSeriesOpensDays: integer('reg_series_opens_days').notNull().default(7),
    regFeeKobo: integer('reg_fee_kobo').notNull().default(0),
    regHoldHours: integer('reg_hold_hours'),
    regGroupEnabled: integer('reg_group_enabled', { mode: 'boolean' }).notNull().default(true),
    regGroupMaxSize: integer('reg_group_max_size').notNull().default(30),
    bankName: text('bank_name'),
    bankAccountName: text('bank_account_name'),
    bankAccountNumber: text('bank_account_number'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_events_unit_status_start').on(table.unitId, table.status, table.startAt),
    index('idx_events_family').on(table.familyId),
    index('idx_events_status_end').on(table.status, table.endAt),
  ],
);

export const exceptions = sqliteTable(
  'exceptions',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    occurrenceKey: text('occurrence_key').notNull(),
    cancelled: integer('cancelled', { mode: 'boolean' }).notNull().default(false),
    reason: text('reason'),
    startAt: integer('start_at'),
    endAt: integer('end_at'),
    allDay: integer('all_day', { mode: 'boolean' }),
    venue: text('venue'),
    town: text('town'),
    street: text('street'),
    state: text('state'),
    onlineOnly: integer('online_only', { mode: 'boolean' }),
    onlineLink: text('online_link'),
    title: text('title'),
    description: text('description'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.occurrenceKey] })],
);

export const submissions = sqliteTable(
  'submissions',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id),
    occurrenceKey: text('occurrence_key').notNull(),
    userId: text('user_id'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    paymentRef: text('payment_ref').notNull().unique(),
    isGroup: integer('is_group', { mode: 'boolean' }).notNull().default(false),
    email: text('email'),
    phone: text('phone'),
    churchLabel: text('church_label'),
    status: text('status').notNull(),
    previousStatus: text('previous_status'),
    feeKobo: integer('fee_kobo').notNull().default(0),
    totalDueKobo: integer('total_due_kobo').notNull().default(0),
    holdExpiresAt: integer('hold_expires_at'),
    holdRemindedAt: integer('hold_reminded_at'),
    senderName: text('sender_name'),
    txRef: text('tx_ref'),
    receiptKey: text('receipt_key'),
    receiptContentType: text('receipt_content_type'),
    reasonOrNote: text('reason_or_note'),
    refundToArrange: integer('refund_to_arrange', { mode: 'boolean' }).notNull().default(false),
    consentVersion: text('consent_version').notNull(),
    consentedAt: integer('consented_at').notNull(),
    groupConsentAt: integer('group_consent_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_submissions_event_occ_status').on(table.eventId, table.occurrenceKey, table.status),
    index('idx_submissions_user').on(table.userId),
    index('idx_submissions_email').on(table.email),
    index('idx_submissions_txref').on(table.txRef),
  ],
);

export const attendees = sqliteTable(
  'attendees',
  {
    id: text('id').primaryKey(),
    submissionId: text('submission_id')
      .notNull()
      .references(() => submissions.id, { onDelete: 'cascade' }),
    number: text('number').notNull().unique(),
    name: text('name').notNull(),
    normalisedName: text('normalised_name').notNull(),
    gender: text('gender').notNull(),
    ageGroup: text('age_group').notNull(),
    under18: integer('under_18', { mode: 'boolean' }).notNull().default(false),
    phone: text('phone'),
    guardianName: text('guardian_name'),
    guardianPhone: text('guardian_phone'),
    guardianConsentedAt: integer('guardian_consented_at'),
    cancelledAt: integer('cancelled_at'),
    anonymisedAt: integer('anonymised_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_attendees_submission').on(table.submissionId),
    index('idx_attendees_norm_name').on(table.normalisedName),
  ],
);

export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    id: text('id').primaryKey(),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userId: text('user_id'),
    deviceId: text('device_id'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_push_user').on(table.userId),
    index('idx_push_device').on(table.deviceId),
  ],
);

export const follows = sqliteTable(
  'follows',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => eventFamilies.id, { onDelete: 'cascade' }),
    userId: text('user_id'),
    deviceId: text('device_id'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_follows_family').on(table.familyId),
    index('idx_follows_user').on(table.userId),
    index('idx_follows_device').on(table.deviceId),
  ],
);

export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    audienceType: text('audience_type').notNull(), // unit_feed | event_date | unit_leaders | person | mission_admins
    audienceId: text('audience_id').notNull(),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    link: text('link').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_notifications_audience').on(table.audienceType, table.audienceId, table.createdAt),
  ],
);

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    type: text('type').notNull(),
    payloadJson: text('payload_json').notNull(),
    runAt: integer('run_at').notNull(),
    position: integer('position').notNull().default(0),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    doneAt: integer('done_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_jobs_due').on(table.doneAt, table.runAt)],
);

export const emailQueue = sqliteTable(
  'email_queue',
  {
    id: text('id').primaryKey(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    priority: text('priority').notNull(), // transactional | other
    toEmail: text('to_email').notNull(),
    subject: text('subject').notNull(),
    htmlBody: text('html_body').notNull(),
    textBody: text('text_body').notNull(),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    expiresAt: integer('expires_at').notNull(),
    sentAt: integer('sent_at'),
    droppedAt: integer('dropped_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_email_queue_pending').on(table.sentAt, table.droppedAt, table.priority)],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    actorUserId: text('actor_user_id'),
    actorLabel: text('actor_label').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    details: text('details').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_audit_created').on(table.createdAt)],
);

export const usageCounters = sqliteTable(
  'usage_counters',
  {
    day: text('day').notNull(), // YYYY-MM-DD UTC or 'global'
    counter: text('counter').notNull(),
    value: integer('value').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.counter] })],
);

export const storedFiles = sqliteTable(
  'stored_files',
  {
    key: text('key').primaryKey(),
    kind: text('kind').notNull(), // flyer | receipt
    sizeBytes: integer('size_bytes').notNull(),
    contentType: text('content_type').notNull(),
    deleteAfter: integer('delete_after'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_files_delete_after').on(table.deleteAfter)],
);
