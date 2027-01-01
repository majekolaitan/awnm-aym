// src/worker/db/schema/events.ts
import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { units } from './org';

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
    preHideStatus: text('pre_hide_status'),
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