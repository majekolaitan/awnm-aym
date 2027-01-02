import { EMAIL_DROP_AFTER_MS } from '../../../../shared/constants';
import { formatDateTime } from '../../../../shared/format';
import { randomId } from '../../../services/crypto';
import { renderEmailHtml } from '../../../services/email';
import { clip, type FamilyRow } from './helpers';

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
    cutoffOccurrenceKey?: string;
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
    cutoffOccurrenceKey,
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
    ...(isSeries && cutoffOccurrenceKey ? { cutoffOccurrenceKey } : {}),
    title: `Event updated: ${title}`,
    body: summary,
    link,
  });

  const upcomingClause =
    isSeries && cutoffOccurrenceKey ? 'AND occurrence_key >= ?' : '';
  const upcomingBinds: Array<string | number> =
    isSeries && cutoffOccurrenceKey ? [cutoffOccurrenceKey] : [];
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
           ${upcomingClause}
           ${existsClause}`,
      )
      .bind(
        clip(`Event updated: ${title}`, 140),
        clip(summary, 500),
        clip(link, 300),
        now,
        eventId,
        ...upcomingBinds,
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
           ${upcomingClause}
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
        ...upcomingBinds,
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
    cutoffOccurrenceKey?: string;
  },
) {
  await rawDb.batch(buildEventScheduleChangedStatements(rawDb, params));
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