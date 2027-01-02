import { EMAIL_DROP_AFTER_MS } from '../../../../shared/constants';
import type { BankAccount, Unit } from '../../../../shared/types';
import type { events } from '../../../db/schema';
import { randomId } from '../../../services/crypto';
import { renderEmailHtml } from '../../../services/email';
import { clip } from './helpers';

export function hasEventBankChanged(
  existing: Pick<
    typeof events.$inferSelect,
    'bankName' | 'bankAccountName' | 'bankAccountNumber'
  >,
  nextBank: BankAccount | null | undefined,
): boolean {
  return (
    (existing.bankAccountNumber ?? null) !== (nextBank?.accountNumber ?? null) ||
    (existing.bankName ?? null) !== (nextBank?.bankName ?? null) ||
    (existing.bankAccountName ?? null) !== (nextBank?.accountName ?? null)
  );
}

export function buildEventBankChangedStatementsIfChanged(
  rawDb: D1Database,
  params: {
    existing: Pick<
      typeof events.$inferSelect,
      'status' | 'bankName' | 'bankAccountName' | 'bankAccountNumber'
    >;
    nextBank: BankAccount | null | undefined;
    actor: { id: string; email: string; name: string };
    unit: Unit;
    eventId: string;
    title: string;
    now: number;
    guardVersion?: number;
    requireEventExists?: boolean;
  },
): D1PreparedStatement[] {
  const {
    existing,
    nextBank,
    actor,
    unit,
    eventId,
    title,
    now,
    guardVersion,
    requireEventExists = false,
  } = params;

  if (existing.status === 'draft' || !hasEventBankChanged(existing, nextBank)) {
    return [];
  }

  const hasGuard = guardVersion !== undefined || requireEventExists;
  const whereGuardClause =
    guardVersion !== undefined
      ? 'WHERE EXISTS (SELECT 1 FROM events WHERE id = ? AND version = ? AND updated_at = ?)'
      : requireEventExists
        ? 'WHERE EXISTS (SELECT 1 FROM events WHERE id = ?)'
        : '';
  const andGuardClause =
    guardVersion !== undefined
      ? 'AND EXISTS (SELECT 1 FROM events WHERE id = ? AND version = ? AND updated_at = ?)'
      : requireEventExists
        ? 'AND EXISTS (SELECT 1 FROM events WHERE id = ?)'
        : '';
  const guardBinds: Array<string | number> =
    guardVersion !== undefined
      ? [eventId, guardVersion, now]
      : requireEventExists
        ? [eventId]
        : [];

  const expiresAt = now + EMAIL_DROP_AFTER_MS;
  const htmlBody = renderEmailHtml({
    title: 'Payment account updated',
    bodyParagraphs: [
      `The payment bank account for ${title} has changed.`,
      'Please check your registration link before making a transfer.',
    ],
  });
  const textBody = `The bank account for ${title} has changed. Check your registration link before transferring.`;
  const pushPayload = JSON.stringify({
    eventId,
    title: 'Payment account changed',
    body: `The bank account for ${title} was updated. Check your ticket before transferring.`,
    link: '/tickets',
  });

  return [
    rawDb
      .prepare(
        `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
         SELECT ?, ?, ?, 'event_bank_updated', 'event', ?, ?, ?
         ${whereGuardClause}`,
      )
      .bind(
        randomId('aud'),
        actor.id,
        actor.email,
        eventId,
        clip(`Bank account updated on ${title}`, 1000),
        now,
        ...guardBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at)
         SELECT ?, 'mission_admins', 'all', 'bank_changed', 'Event bank account updated', ?, ?, ?
         ${whereGuardClause}`,
      )
      .bind(
        randomId('nt'),
        clip(`${actor.name} updated the bank account on "${title}" (${unit.name}).`, 500),
        clip(`/manage/events/${eventId}`, 300),
        now,
        ...guardBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at)
         SELECT
           'nt_' || lower(hex(randomblob(8))),
           'person',
           user_id,
           'event_bank_changed',
           'Payment account changed',
           ?,
           '/tickets',
           ?
         FROM submissions
         WHERE event_id = ?
           AND status = 'pending_payment'
           AND user_id IS NOT NULL
           ${andGuardClause}`,
      )
      .bind(
        clip(`The bank account for ${title} was updated. Check your ticket before transferring.`, 500),
        now,
        eventId,
        ...guardBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO email_queue (
           id, dedupe_key, priority, to_email, subject, html_body, text_body,
           attempts, expires_at, created_at, updated_at
         )
         SELECT
           'em_' || lower(hex(randomblob(8))),
           'bank_chg:' || id || ':' || ?,
           'transactional',
           lower(trim(email)),
           ?, ?, ?, 0, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND status = 'pending_payment'
           AND email IS NOT NULL
           AND trim(email) != ''
           ${andGuardClause}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        String(now),
        `Bank account updated for ${title}`,
        htmlBody,
        textBody,
        expiresAt,
        now,
        now,
        eventId,
        ...guardBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO jobs (id, dedupe_key, type, payload_json, run_at, position, attempts, created_at, updated_at)
         SELECT ?, ?, 'event_bank_changed', ?, ?, 0, 0, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM submissions
           WHERE event_id = ? AND status = 'pending_payment'
         )
         ${hasGuard ? andGuardClause : ''}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        randomId('job'),
        `bank_chg_push:${eventId}:${now}`,
        pushPayload,
        now,
        now,
        now,
        eventId,
        ...guardBinds,
      ),
  ];
}