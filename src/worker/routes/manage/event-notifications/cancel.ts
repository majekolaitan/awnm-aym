import { EMAIL_DROP_AFTER_MS } from '../../../../shared/constants';
import { randomId } from '../../../services/crypto';
import { renderEmailHtml } from '../../../services/email';
import { clip, type FamilyRow } from './helpers';

export function buildCancelAndNotifyEventStatements(
  rawDb: D1Database,
  params: {
    eventId: string;
    fam?: FamilyRow;
    eventTitle: string;
    reason: string;
    now: number;
    guardVersion?: number;
    isSeries?: boolean;
    cutoffOccurrenceKey?: string;
  },
): D1PreparedStatement[] {
  const {
    eventId,
    fam,
    eventTitle,
    reason,
    now,
    guardVersion,
    isSeries = false,
    cutoffOccurrenceKey,
  } = params;
  const expiresAt = now + EMAIL_DROP_AFTER_MS;
  const subject = `Cancelled: ${eventTitle}`;
  const textBody = `${eventTitle} has been cancelled. Reason: ${reason}`;
  const refundHtml = renderEmailHtml({
    title: `Event cancelled: ${eventTitle}`,
    bodyParagraphs: [
      `Unfortunately, ${eventTitle} has been cancelled.`,
      `Reason: ${reason}`,
      'If you have already paid, please contact the organiser to review or arrange your refund offline.',
    ],
  });
  const standardHtml = renderEmailHtml({
    title: `Event cancelled: ${eventTitle}`,
    bodyParagraphs: [
      `Unfortunately, ${eventTitle} has been cancelled.`,
      `Reason: ${reason}`,
      'No further action is needed.',
    ],
  });

  const filterUpcomingClause =
    isSeries && cutoffOccurrenceKey ? 'AND occurrence_key >= ?' : '';
  const upcomingBinds: Array<string | number> =
    isSeries && cutoffOccurrenceKey ? [cutoffOccurrenceKey] : [];

  const andGuardClause =
    guardVersion !== undefined
      ? `AND EXISTS (
           SELECT 1 FROM events
           WHERE id = ? AND status = 'cancelled' AND version = ? AND updated_at = ?
         )`
      : '';
  const guardBinds: Array<string | number> =
    guardVersion !== undefined ? [eventId, guardVersion, now] : [];

  // Insert notifications, emails, and push job BEFORE transitioning submissions.status so
  // set-based queries observe pre-cancel status (including paid refund flags).
  const stmts: D1PreparedStatement[] = [
    rawDb
      .prepare(
        `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at)
         SELECT
           'nt_' || lower(hex(randomblob(8))),
           'person',
           user_id,
           'event_cancelled',
           ?, ?, '/tickets', ?
         FROM submissions
         WHERE event_id = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           AND user_id IS NOT NULL
           ${filterUpcomingClause}
           ${andGuardClause}`,
      )
      .bind(
        clip(`Cancelled: ${eventTitle}`, 140),
        clip(reason, 500),
        now,
        eventId,
        ...upcomingBinds,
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
           'ev_cancel:' || id,
           'transactional',
           lower(trim(email)),
           ?, ?, ?, 0, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND status IN ('confirmed', 'proof_submitted')
           AND fee_kobo > 0
           AND email IS NOT NULL
           AND trim(email) != ''
           ${filterUpcomingClause}
           ${andGuardClause}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        subject,
        refundHtml,
        textBody,
        expiresAt,
        now,
        now,
        eventId,
        ...upcomingBinds,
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
           'ev_cancel:' || id,
           'transactional',
           lower(trim(email)),
           ?, ?, ?, 0, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           AND NOT (status IN ('confirmed', 'proof_submitted') AND fee_kobo > 0)
           AND email IS NOT NULL
           AND trim(email) != ''
           ${filterUpcomingClause}
           ${andGuardClause}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        subject,
        standardHtml,
        textBody,
        expiresAt,
        now,
        now,
        eventId,
        ...upcomingBinds,
        ...guardBinds,
      ),
  ];

  if (fam) {
    stmts.push(
      rawDb
        .prepare(
          `INSERT INTO jobs (id, dedupe_key, type, payload_json, run_at, position, attempts, created_at, updated_at)
           SELECT ?, ?, 'event_changed', ?, ?, 0, 0, ?, ?
           WHERE 1 = 1 ${andGuardClause}
           ON CONFLICT (dedupe_key) DO NOTHING`,
        )
        .bind(
          randomId('job'),
          `ev_cancel_push:${eventId}:${now}`,
          JSON.stringify({
            eventId,
            familyId: fam.id,
            occurrenceKey: '',
            cancelledAt: now,
            title: `Cancelled: ${eventTitle}`,
            body: clip(reason, 500),
            link: `/e/${fam.slug}-${fam.code}`,
          }),
          now,
          now,
          now,
          ...guardBinds,
        ),
    );
  }

  stmts.push(
    rawDb
      .prepare(
        `UPDATE submissions
         SET status = 'cancelled',
             refund_to_arrange = CASE
               WHEN status IN ('confirmed', 'proof_submitted') AND fee_kobo > 0 THEN 1
               ELSE refund_to_arrange
             END,
             updated_at = ?
         WHERE event_id = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           ${filterUpcomingClause}
           ${andGuardClause}`,
      )
      .bind(now, eventId, ...upcomingBinds, ...guardBinds),
  );

  return stmts;
}

export function buildCancelAndNotifyOccurrenceStatements(
  rawDb: D1Database,
  params: {
    eventId: string;
    fam: FamilyRow | undefined;
    eventTitle: string;
    occurrenceKey: string;
    reason: string | null;
    now: number;
  },
): D1PreparedStatement[] {
  const { eventId, fam, eventTitle, occurrenceKey, reason, now } = params;
  const dateLabel = occurrenceKey.slice(0, 10);
  const expiresAt = now + EMAIL_DROP_AFTER_MS;
  const body = reason || `The ${dateLabel} session was cancelled.`;
  const reasonLine = reason ? `Reason: ${reason}` : 'Other dates in this series are unchanged.';
  const subject = `Cancelled date: ${eventTitle}`;
  const textBody = `${eventTitle} on ${dateLabel} was cancelled. ${reason ?? ''}`;
  const refundHtml = renderEmailHtml({
    title: `Session cancelled: ${eventTitle}`,
    bodyParagraphs: [
      `The session on ${dateLabel} has been cancelled.`,
      reasonLine,
      'If you have already paid, please contact the organiser to review or arrange your refund offline.',
    ],
  });
  const standardHtml = renderEmailHtml({
    title: `Session cancelled: ${eventTitle}`,
    bodyParagraphs: [`The session on ${dateLabel} has been cancelled.`, reasonLine],
  });

  const stmts: D1PreparedStatement[] = [
    rawDb
      .prepare(
        `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at)
         SELECT
           'nt_' || lower(hex(randomblob(8))),
           'person',
           user_id,
           'occurrence_cancelled',
           ?, ?, '/tickets', ?
         FROM submissions
         WHERE event_id = ?
           AND occurrence_key = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           AND user_id IS NOT NULL`,
      )
      .bind(clip(`Date cancelled: ${eventTitle}`, 140), clip(body, 500), now, eventId, occurrenceKey),
    rawDb
      .prepare(
        `INSERT INTO email_queue (
           id, dedupe_key, priority, to_email, subject, html_body, text_body,
           attempts, expires_at, created_at, updated_at
         )
         SELECT
           'em_' || lower(hex(randomblob(8))),
           'occ_cancel:' || id || ':' || ?,
           'transactional',
           lower(trim(email)),
           ?, ?, ?, 0, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND occurrence_key = ?
           AND status IN ('confirmed', 'proof_submitted')
           AND fee_kobo > 0
           AND email IS NOT NULL
           AND trim(email) != ''
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(String(now), subject, refundHtml, textBody, expiresAt, now, now, eventId, occurrenceKey),
    rawDb
      .prepare(
        `INSERT INTO email_queue (
           id, dedupe_key, priority, to_email, subject, html_body, text_body,
           attempts, expires_at, created_at, updated_at
         )
         SELECT
           'em_' || lower(hex(randomblob(8))),
           'occ_cancel:' || id || ':' || ?,
           'transactional',
           lower(trim(email)),
           ?, ?, ?, 0, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND occurrence_key = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           AND NOT (status IN ('confirmed', 'proof_submitted') AND fee_kobo > 0)
           AND email IS NOT NULL
           AND trim(email) != ''
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(String(now), subject, standardHtml, textBody, expiresAt, now, now, eventId, occurrenceKey),
    rawDb
      .prepare(
        `UPDATE submissions
         SET status = 'cancelled',
             refund_to_arrange = CASE
               WHEN status IN ('confirmed', 'proof_submitted') AND fee_kobo > 0 THEN 1
               ELSE refund_to_arrange
             END,
             updated_at = ?
         WHERE event_id = ?
           AND occurrence_key = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      )
      .bind(now, eventId, occurrenceKey),
  ];

  if (fam) {
    stmts.push(
      rawDb
        .prepare(
          `INSERT INTO jobs (id, dedupe_key, type, payload_json, run_at, position, attempts, created_at, updated_at)
           VALUES (?, ?, 'event_changed', ?, ?, 0, 0, ?, ?)
           ON CONFLICT (dedupe_key) DO NOTHING`,
        )
        .bind(
          randomId('job'),
          `occ_cancel_push:${eventId}:${occurrenceKey}:${now}`,
          JSON.stringify({
            eventId,
            familyId: fam.id,
            occurrenceKey,
            cancelledAt: now,
            title: `Date cancelled: ${eventTitle}`,
            body,
            link: `/e/${fam.slug}-${fam.code}?d=${dateLabel}`,
          }),
          now,
          now,
          now,
        ),
    );
  }

  return stmts;
}