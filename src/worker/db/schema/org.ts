import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { user } from './auth';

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
    uniqueIndex('idx_assignments_unique').on(table.unitId, table.userId, table.role),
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