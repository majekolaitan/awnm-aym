import { and, eq, gte, or, sql } from 'drizzle-orm';
import { findClashes } from '../../../shared/clashes';
import { EMAIL_DROP_AFTER_MS } from '../../../shared/constants';
import { formatDateTime } from '../../../shared/format';
import type { expand } from '../../../shared/recurrence';
import type { BankAccount, Unit } from '../../../shared/types';
import { events, type eventFamilies } from '../../db/schema';
import { randomId } from '../../services/crypto';
import { renderEmailHtml } from '../../services/email';
import { loadEventsWithFamiliesAndExceptions, mapPublicEvent } from '../../services/events';
import { createNotification, enqueueJob } from '../../services/notify';
import type { AppDb } from './shared';

type FamilyRow = typeof eventFamilies.$inferSelect;

function clip(value: string, max: number): string {
  return value.slice(0, max);
}

export async function notifyOverlapLeaders(
  rawDb: D1Database,
  db: AppDb,
  allUnits: Unit[],
  candidateEv: ReturnType<typeof mapPublicEvent>,
  candidateOccurrenceOnly?: ReturnType<typeof expand>[number],
) {
  const now = Date.now();
  const existingRows = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.status, 'published'),
        or(gte(events.endAt, now), sql`${events.recurrenceJson} IS NOT NULL`),
      ),
    );
  const rel = await loadEventsWithFamiliesAndExceptions(db, existingRows);
  const existingPub = existingRows
    .map((r) => {
      const data = rel.get(r.id);
      return data ? mapPublicEvent(r, data.fam, data.excs) : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const clashes = findClashes({
    candidate: candidateEv,
    candidateOccurrenceOnly,
    existingEvents: existingPub,
    units: allUnits,
    fromMs: Date.now(),
  });

  const seenUnits = new Set<string>();
  const notifItems: Array<{
    id: string;
    audienceType: string;
    audienceId: string;
    type: string;
    title: string;
    body: string;
    link: string;
    createdAt: number;
  }> = [];

  for (const b of clashes.below) {
    const key = `${b.unitId}:${b.eventId}`;
    if (seenUnits.has(key)) continue;
    seenUnits.add(key);
    notifItems.push({
      id: randomId('nt'),
      audienceType: 'unit_leaders',
      audienceId: b.unitId,
      type: 'overlap_notice',
      title: 'Higher-unit event overlaps yours',
      body: clip(
        `${candidateEv.title} (${formatDateTime(candidateOccurrenceOnly?.startAt ?? candidateEv.startAt)}) overlaps ${b.title}. Open Manage to cancel that date if needed.`,
        500,
      ),
      link: clip(`/manage/events/${b.eventId}`, 300),
      createdAt: now,
    });
  }

  if (notifItems.length === 0) return;

  await rawDb
    .prepare(
      `INSERT INTO notifications (
         id, audience_type, audience_id, type, title, body, link, created_at
       )
       SELECT
         json_extract(value, '$.id'),
         json_extract(value, '$.audienceType'),
         json_extract(value, '$.audienceId'),
         json_extract(value, '$.type'),
         json_extract(value, '$.title'),
         json_extract(value, '$.body'),
         json_extract(value, '$.link'),
         json_extract(value, '$.createdAt')
       FROM json_each(?)`,
    )
    .bind(JSON.stringify(notifItems))
    .run();
}

export async function notifyNewPublishedEvent(
  db: AppDb,
  params: {
    unit: Unit;
    eventId: string;
    title: string;
    startAt: number;
    venue: string;
    slug: string;
    code: string;
  },
) {
  const { unit, eventId, title, startAt, venue, slug, code } = params;
  await createNotification(db, {
    audienceType: 'unit_feed',
    audienceId: unit.id,
    type: 'new_event',
    title: `New event: ${title}`,
    body: `${formatDateTime(startAt)}${venue ? ` · ${venue}` : ''}`,
    link: `/e/${slug}-${code}`,
  });
  await enqueueJob(db, {
    dedupeKey: `new_ev:${eventId}`,
    type: 'new_event_push',
    payload: {
      unitId: unit.id,
      eventId,
      title,
      body: `${formatDateTime(startAt)} · ${unit.name}`,
      link: `/e/${slug}-${code}`,
    },
  });
}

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

export function buildEventScheduleChangedStatements(
  rawDb: D1Database,
  params: {
    eventId: string;
    fam: FamilyRow;
    isSeries: boolean;
    title: string;
    startAt: number;
    allDay?: boolean;
    venue: string;
    origin: string;
    now: number;
    scheduleNote?: string;
    requireEventExists?: boolean;
  },
): D1PreparedStatement[] {
  const {
    eventId,
    fam,
    isSeries,
    title,
    startAt,
    allDay = false,
    venue,
    origin,
    now,
    scheduleNote,
    requireEventExists = false,
  } = params;
  const link = `/e/${fam.slug}-${fam.code}`;
  const when = formatDateTime(startAt, 'Africa/Lagos', !allDay);
  const baseSummary = `${when}${venue ? ` · ${venue}` : ''}`;
  const summary = scheduleNote ? `${baseSummary} · ${scheduleNote}` : baseSummary;
  const expiresAt = now + EMAIL_DROP_AFTER_MS;
  const bodyParagraphs = [
    `The date, time or venue for ${title} has changed.`,
    `Updated schedule: ${summary}`,
  ];
  if (isSeries) {
    bodyParagraphs.push('Any upcoming registrations have been updated to the new schedule.');
  }
  const htmlBody = renderEmailHtml({
    title: `Event updated: ${title}`,
    bodyParagraphs,
    ctaLabel: 'View updated event',
    ctaUrl: `${origin}${link}`,
  });
  const textBody = `${title} has been updated: ${summary}`;
  const pushPayload = JSON.stringify({
    eventId,
    familyId: fam.id,
    occurrenceKey: isSeries ? '' : 'single',
    title: `Event updated: ${title}`,
    body: summary,
    link,
  });

  const existsClause = requireEventExists
    ? 'AND EXISTS (SELECT 1 FROM events WHERE id = ?)'
    : '';
  const existsBinds = requireEventExists ? [eventId] : [];

  return [
    rawDb
      .prepare(
        `INSERT INTO jobs (id, dedupe_key, type, payload_json, run_at, position, attempts, created_at, updated_at)
         SELECT ?, ?, 'event_changed', ?, ?, 0, 0, ?, ?
         WHERE 1 = 1 ${existsClause}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(randomId('job'), `ev_chg:${eventId}:${now}`, pushPayload, now, now, now, ...existsBinds),
    rawDb
      .prepare(
        `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at)
         SELECT
           'nt_' || lower(hex(randomblob(8))),
           'person',
           user_id,
           'event_changed',
           ?, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           AND user_id IS NOT NULL
           ${existsClause}`,
      )
      .bind(
        clip(`Event updated: ${title}`, 140),
        clip(summary, 500),
        clip(link, 300),
        now,
        eventId,
        ...existsBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO email_queue (
           id, dedupe_key, priority, to_email, subject, html_body, text_body,
           attempts, expires_at, created_at, updated_at
         )
         SELECT
           'em_' || lower(hex(randomblob(8))),
           'ev_chg_em:' || id || ':' || ?,
           'transactional',
           lower(trim(email)),
           ?, ?, ?, 0, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           AND email IS NOT NULL
           AND trim(email) != ''
           ${existsClause}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        String(now),
        `Event updated: ${title}`,
        htmlBody,
        textBody,
        expiresAt,
        now,
        now,
        eventId,
        ...existsBinds,
      ),
  ];
}

export async function notifyEventScheduleChanged(
  rawDb: D1Database,
  params: {
    eventId: string;
    fam: FamilyRow;
    isSeries: boolean;
    title: string;
    startAt: number;
    allDay?: boolean;
    venue: string;
    origin: string;
    now: number;
    scheduleNote?: string;
  },
) {
  await rawDb.batch(buildEventScheduleChangedStatements(rawDb, params));
}

export function buildCancelAndNotifyEventStatements(
  rawDb: D1Database,
  params: {
    eventId: string;
    fam?: FamilyRow;
    eventTitle: string;
    reason: string;
    now: number;
    guardVersion?: number;
  },
): D1PreparedStatement[] {
  const { eventId, fam, eventTitle, reason, now, guardVersion } = params;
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
           ${andGuardClause}`,
      )
      .bind(clip(`Cancelled: ${eventTitle}`, 140), clip(reason, 500), now, eventId, ...guardBinds),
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
           ${andGuardClause}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(subject, refundHtml, textBody, expiresAt, now, now, eventId, ...guardBinds),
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
           ${andGuardClause}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(subject, standardHtml, textBody, expiresAt, now, now, eventId, ...guardBinds),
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
           ${andGuardClause}`,
      )
      .bind(now, eventId, ...guardBinds),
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

export function buildNotifyOccurrenceUpdatedStatements(
  rawDb: D1Database,
  params: {
    eventId: string;
    fam: FamilyRow;
    occurrenceKey: string;
    title: string;
    startAt: number | null;
    venue: string | null;
    now: number;
  },
): D1PreparedStatement[] {
  const { eventId, fam, occurrenceKey, title, startAt, venue, now } = params;
  const dateLabel = occurrenceKey.slice(0, 10);
  const startLabel = startAt ? formatDateTime(startAt) : dateLabel;
  const summary = `${startLabel}${venue ? ` · ${venue}` : ''}`;
  const expiresAt = now + EMAIL_DROP_AFTER_MS;
  const htmlBody = renderEmailHtml({
    title: `Session updated: ${title}`,
    bodyParagraphs: [`The ${dateLabel} session has changed.`, `Updated details: ${summary}`],
  });
  const textBody = `${title} (${dateLabel}) updated: ${startLabel}`;

  return [
    rawDb
      .prepare(
        `INSERT INTO jobs (id, dedupe_key, type, payload_json, run_at, position, attempts, created_at, updated_at)
         VALUES (?, ?, 'event_changed', ?, ?, 0, 0, ?, ?)
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        randomId('job'),
        `occ_chg_push:${eventId}:${occurrenceKey}:${now}`,
        JSON.stringify({
          eventId,
          familyId: fam.id,
          occurrenceKey,
          title: `Date updated: ${title}`,
          body: summary,
          link: `/e/${fam.slug}-${fam.code}?d=${dateLabel}`,
        }),
        now,
        now,
        now,
      ),
    rawDb
      .prepare(
        `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at)
         SELECT
           'nt_' || lower(hex(randomblob(8))),
           'person',
           user_id,
           'event_changed',
           ?, ?, '/tickets', ?
         FROM submissions
         WHERE event_id = ?
           AND occurrence_key = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           AND user_id IS NOT NULL`,
      )
      .bind(clip(`Date updated: ${title}`, 140), clip(summary, 500), now, eventId, occurrenceKey),
    rawDb
      .prepare(
        `INSERT INTO email_queue (
           id, dedupe_key, priority, to_email, subject, html_body, text_body,
           attempts, expires_at, created_at, updated_at
         )
         SELECT
           'em_' || lower(hex(randomblob(8))),
           'occ_chg_em:' || id || ':' || ?,
           'transactional',
           lower(trim(email)),
           ?, ?, ?, 0, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND occurrence_key = ?
           AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
           AND email IS NOT NULL
           AND trim(email) != ''
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        String(now),
        `Date updated: ${title}`,
        htmlBody,
        textBody,
        expiresAt,
        now,
        now,
        eventId,
        occurrenceKey,
      ),
  ];
}