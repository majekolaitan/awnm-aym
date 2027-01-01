import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { EMAIL_LIMIT_OTHER, EMAIL_LIMIT_TRANSACTIONAL } from '../../../shared/constants';
import type { AppDb } from '../../db';
import { emailQueue, jobs, pushSubscriptions } from '../../db/schema';
import type { Env } from '../../env';
import { utcDayKey } from '../../services/crypto';
import { getDailyEmailCounts, postBrevoEmail } from '../../services/email';
import { createNotification } from '../../services/notify';
import { sendWebPushToSub } from '../../services/push';
import { findTargetPushSubscriptions, type JobTargetPayload } from './push-targets';

// Keep per-alarm subrequests and D1 queries comfortably inside Workers Free (50 max).
const PUSH_BATCH_SIZE = 10;
const EMAIL_BATCH_SIZE = 5;
const MAX_EMAIL_ATTEMPTS = 5;
const IN_FLIGHT_MARKER = 'in_flight';
const EMAIL_BACKOFF_MS = [
  60 * 1000, // after 1st failure: 1 min
  5 * 60 * 1000, // after 2nd failure: 5 min
  15 * 60 * 1000, // after 3rd failure: 15 min
  60 * 60 * 1000, // after 4th failure: 1 hour
] as const;

export interface EmailBatchResult {
  hasMoreImmediate: boolean;
  nextAlarmAt: number | null;
}

function nextUtcMidnightMs(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 5);
}

interface JobPayload extends JobTargetPayload {
  title?: string;
  body?: string;
  link?: string;
  afterSubId?: string;
}

interface ClaimedEmailRow {
  id: string;
  priority: string;
  to_email: string;
  subject: string;
  html_body: string;
  text_body: string;
  attempts: number;
}

export async function processJobsBatch(env: Env, db: AppDb, now: number): Promise<boolean> {
  // Process 1 job per alarm (fetch 2 to detect whether another due job is waiting)
  const dueJobs = await db
    .select()
    .from(jobs)
    .where(and(isNull(jobs.doneAt), lte(jobs.runAt, now)))
    .orderBy(asc(jobs.runAt))
    .limit(2);

  const job = dueJobs[0];
  if (!job) return false;

  let payload: JobPayload;
  try {
    payload = JSON.parse(job.payloadJson) as JobPayload;
  } catch {
    await db
      .update(jobs)
      .set({
        doneAt: now,
        attempts: job.attempts + 1,
        lastError: 'Invalid payload JSON',
        updatedAt: now,
      })
      .where(eq(jobs.id, job.id));
    return dueJobs.length > 1;
  }

  const page = await findTargetPushSubscriptions(db, job.type, payload, {
    afterId: payload.afterSubId,
    limit: PUSH_BATCH_SIZE,
  });
  const slice = page.targets;
  const lastId = page.nextCursorId ?? slice[slice.length - 1]?.id;

  // Persist keyset cursor BEFORE sending so deletions/inserts or crashes never skip or double-send.
  // Do not increment `attempts` on normal pagination batches (Admin Usage reads attempts >= 3 as failed).
  const nextPos = job.position + slice.length;
  const finished = !page.hasMore || !lastId;
  const nextPayload: JobPayload = finished ? payload : { ...payload, afterSubId: lastId };

  await db
    .update(jobs)
    .set({
      position: nextPos,
      payloadJson: JSON.stringify(nextPayload),
      doneAt: finished ? now : null,
      updatedAt: now,
    })
    .where(eq(jobs.id, job.id));

  // On first batch of a reminder, write one shared in-app notification row
  if (
    job.position === 0 &&
    !payload.afterSubId &&
    job.type === 'reminder' &&
    payload.eventId &&
    payload.occurrenceKey
  ) {
    await createNotification(db, {
      audienceType: 'event_date',
      audienceId: `${payload.eventId}:${payload.occurrenceKey}`,
      type: 'reminder',
      title: `Reminder: ${payload.title ?? 'Upcoming event'}`,
      body: payload.body ?? '',
      link: payload.link ?? '/',
    });
  }

  const deadSubIds: string[] = [];
  for (const sub of slice) {
    const result = await sendWebPushToSub(
      env,
      db,
      sub,
      {
        title: payload.title ?? 'AY Events',
        body: payload.body ?? '',
        url: payload.link ?? '/',
        tag: job.dedupeKey,
      },
      { skipDelete: true },
    );
    if (result === 'dead') {
      deadSubIds.push(sub.id);
    }
  }

  if (deadSubIds.length > 0) {
    await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, deadSubIds));
  }

  return !finished || dueJobs.length > 1;
}

export async function processEmailBatch(
  env: Env,
  db: AppDb,
  rawDb: D1Database,
  now: number,
): Promise<EmailBatchResult> {
  // 1. Drop stale queued emails older than 72 hours
  await db
    .update(emailQueue)
    .set({ droppedAt: now, updatedAt: now })
    .where(
      and(isNull(emailQueue.sentAt), isNull(emailQueue.droppedAt), lte(emailQueue.expiresAt, now)),
    );

  // 2. Check daily email quota ONCE for the entire batch
  const day = utcDayKey(now);
  const counts = await getDailyEmailCounts(db, day);
  if (counts.total >= EMAIL_LIMIT_TRANSACTIONAL) {
    return { hasMoreImmediate: false, nextAlarmAt: nextUtcMidnightMs(now) };
  }
  const canSendOther = counts.total < EMAIL_LIMIT_OTHER;

  // 3. Select EMAIL_BATCH_SIZE + 1 eligible rows so we know whether more work awaits
  const pendingConditions = [
    isNull(emailQueue.sentAt),
    isNull(emailQueue.droppedAt),
    lt(emailQueue.attempts, MAX_EMAIL_ATTEMPTS),
    or(isNull(emailQueue.lastError), sql`${emailQueue.lastError} != ${IN_FLIGHT_MARKER}`),
    sql`(
      ${emailQueue.attempts} = 0
      OR ${emailQueue.updatedAt} <= ${now} - CASE ${emailQueue.attempts}
        WHEN 1 THEN ${EMAIL_BACKOFF_MS[0]}
        WHEN 2 THEN ${EMAIL_BACKOFF_MS[1]}
        WHEN 3 THEN ${EMAIL_BACKOFF_MS[2]}
        ELSE ${EMAIL_BACKOFF_MS[3]}
      END
    )`,
  ];
  if (!canSendOther) {
    pendingConditions.push(eq(emailQueue.priority, 'transactional'));
  }

  const candidates = await db
    .select({ id: emailQueue.id, priority: emailQueue.priority })
    .from(emailQueue)
    .where(and(...pendingConditions))
    .orderBy(
      sql`CASE WHEN ${emailQueue.priority} = 'transactional' THEN 0 ELSE 1 END`,
      asc(emailQueue.createdAt),
    )
    .limit(EMAIL_BATCH_SIZE + 1);

  if (candidates.length === 0) {
    return { hasMoreImmediate: false, nextAlarmAt: null };
  }

  const selected = candidates.slice(0, EMAIL_BATCH_SIZE);
  const hasMoreCandidates = candidates.length > EMAIL_BATCH_SIZE;
  const nextCandidate = candidates[EMAIL_BATCH_SIZE];
  const selectedIds = selected.map((r) => r.id);
  const idPlaceholders = selectedIds.map(() => '?').join(', ');

  // 4. Atomically claim rows BEFORE calling Brevo so a crash or limit hit after
  //    sending leaves them marked 'in_flight' instead of re-sending duplicates.
  const claimRes = await rawDb
    .prepare(
      `UPDATE email_queue
       SET attempts = attempts + 1,
           last_error = ?,
           updated_at = ?
       WHERE id IN (${idPlaceholders})
         AND sent_at IS NULL
         AND dropped_at IS NULL
         AND attempts < ?
         AND (last_error IS NULL OR last_error != ?)
       RETURNING id, priority, to_email, subject, html_body, text_body, attempts`,
    )
    .bind(IN_FLIGHT_MARKER, now, ...selectedIds, MAX_EMAIL_ATTEMPTS, IN_FLIGHT_MARKER)
    .all<ClaimedEmailRow>();

  const claimed = (claimRes.results ?? []).sort((a, b) => {
    const aTx = a.priority === 'transactional' ? 0 : 1;
    const bTx = b.priority === 'transactional' ? 0 : 1;
    return aTx - bTx;
  });

  if (claimed.length === 0) {
    return { hasMoreImmediate: hasMoreCandidates, nextAlarmAt: null };
  }

  // 5. Send claimed emails with zero D1 queries inside the fetch loop
  let projectedTotal = counts.total;
  const sentIds: string[] = [];
  const deferredIds: string[] = [];
  const failedUpdates: Array<{ id: string; error: string }> = [];

  for (const item of claimed) {
    const cap =
      item.priority === 'transactional' ? EMAIL_LIMIT_TRANSACTIONAL : EMAIL_LIMIT_OTHER;
    if (projectedTotal >= cap) {
      deferredIds.push(item.id);
      continue;
    }

    const res = await postBrevoEmail(env, {
      toEmail: item.to_email,
      subject: item.subject,
      htmlBody: item.html_body,
      textBody: item.text_body,
    });

    if (res.ok) {
      sentIds.push(item.id);
      projectedTotal++;
    } else {
      failedUpdates.push({ id: item.id, error: res.error ?? 'Send error' });
    }
  }

  // 6. Commit all results and counter increment in a single atomic D1 batch
  const finishNow = Date.now();
  const finishStmts: D1PreparedStatement[] = [];

  if (sentIds.length > 0) {
    const sentPlaceholders = sentIds.map(() => '?').join(', ');
    finishStmts.push(
      rawDb
        .prepare(
          `UPDATE email_queue
           SET sent_at = ?, last_error = NULL, updated_at = ?
           WHERE id IN (${sentPlaceholders})`,
        )
        .bind(finishNow, finishNow, ...sentIds),
      rawDb
        .prepare(
          `INSERT INTO usage_counters (day, counter, value, updated_at)
           VALUES (?, 'emails_total', ?, ?)
           ON CONFLICT (day, counter) DO UPDATE SET
             value = usage_counters.value + excluded.value,
             updated_at = excluded.updated_at`,
        )
        .bind(day, sentIds.length, finishNow),
    );
  }

  if (deferredIds.length > 0) {
    const defPlaceholders = deferredIds.map(() => '?').join(', ');
    finishStmts.push(
      rawDb
        .prepare(
          `UPDATE email_queue
           SET attempts = MAX(0, attempts - 1), last_error = NULL
           WHERE id IN (${defPlaceholders})`,
        )
        .bind(...deferredIds),
    );
  }

  for (const fail of failedUpdates) {
    finishStmts.push(
      rawDb
        .prepare(`UPDATE email_queue SET last_error = ?, updated_at = ? WHERE id = ?`)
        .bind(fail.error.slice(0, 500), finishNow, fail.id),
    );
  }

  if (finishStmts.length > 0) {
    await rawDb.batch(finishStmts);
  }

  if (projectedTotal >= EMAIL_LIMIT_TRANSACTIONAL) {
    return { hasMoreImmediate: false, nextAlarmAt: nextUtcMidnightMs(finishNow) };
  }

  // If every email in the batch failed, back off instead of hammering Brevo every second
  if (sentIds.length === 0 && failedUpdates.length > 0) {
    return { hasMoreImmediate: false, nextAlarmAt: finishNow + EMAIL_BACKOFF_MS[0] };
  }

  if (projectedTotal >= EMAIL_LIMIT_OTHER) {
    if (hasMoreCandidates && nextCandidate?.priority === 'transactional') {
      return { hasMoreImmediate: true, nextAlarmAt: null };
    }
    return {
      hasMoreImmediate: false,
      nextAlarmAt: deferredIds.length > 0 || hasMoreCandidates ? nextUtcMidnightMs(finishNow) : null,
    };
  }

  return { hasMoreImmediate: hasMoreCandidates, nextAlarmAt: null };
}
