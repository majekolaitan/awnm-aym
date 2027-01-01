import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { events } from './events';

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
    requestHash: text('request_hash'),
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