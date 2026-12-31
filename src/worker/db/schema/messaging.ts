import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { eventFamilies } from './events';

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