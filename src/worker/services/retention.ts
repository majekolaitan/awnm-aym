import { and, eq, isNotNull, lt, or, sql } from 'drizzle-orm';
import {
  ATTENDEE_ANONYMISE_DAYS,
  AUDIT_RETENTION_DAYS,
  FLYER_RETENTION_DAYS,
  NOTIFICATION_RETENTION_DAYS,
} from '../../shared/constants';
import type { AppDb } from '../db';
import {
  appRateLimits,
  auditLog,
  emailQueue,
  events,
  jobs,
  notifications,
  storedFiles,
  submissions,
} from '../db/schema';
import { deleteStoredFile } from './files';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const EMAIL_QUEUE_RETENTION_DAYS = 7;
const MAX_KV_DELETES_PER_SWEEP = 10;

/**
 * Daily retention & NDPA 2023 cleanup sweep.
 * Safe to run repeatedly; deletes small batches to stay inside CPU/query limits.
 * Returns true when more KV files remain to be deleted in a follow-up pass.
 */
export async function runRetentionSweep(
  db: AppDb,
  kv: KVNamespace,
  nowMs: number,
): Promise<boolean> {
  let kvDeletes = 0;
  let hasMore = false;

  // 1. Delete expired receipts (90 days after event)
  const receiptBudget = MAX_KV_DELETES_PER_SWEEP - kvDeletes;
  if (receiptBudget > 0) {
    const expiredFiles = await db
      .select({ key: storedFiles.key })
      .from(storedFiles)
      .where(and(isNotNull(storedFiles.deleteAfter), lt(storedFiles.deleteAfter, nowMs)))
      .limit(receiptBudget + 1);

    if (expiredFiles.length > receiptBudget) hasMore = true;
    for (const f of expiredFiles.slice(0, receiptBudget)) {
      await deleteStoredFile(kv, db, f.key);
      kvDeletes++;
      await db
        .update(submissions)
        .set({ receiptKey: null, receiptContentType: null, updatedAt: nowMs })
        .where(eq(submissions.receiptKey, f.key));
    }
  }

  // 2. Delete old notifications (90 days)
  const notifCutoff = nowMs - NOTIFICATION_RETENTION_DAYS * MS_PER_DAY;
  await db.delete(notifications).where(lt(notifications.createdAt, notifCutoff));

  // 3. Delete old audit log entries (24 months)
  const auditCutoff = nowMs - AUDIT_RETENTION_DAYS * MS_PER_DAY;
  await db.delete(auditLog).where(lt(auditLog.createdAt, auditCutoff));

  // 4. Anonymise attendee & guardian details 12 months after event (or recurring occurrence) ends
  const anonCutoff = nowMs - ATTENDEE_ANONYMISE_DAYS * MS_PER_DAY;
  const anonCutoffDate = new Date(anonCutoff).toISOString().slice(0, 10);
  await db.run(
    sql`UPDATE attendees
        SET name = 'Anonymised',
            normalised_name = 'anonymised',
            phone = NULL,
            guardian_name = NULL,
            guardian_phone = NULL,
            anonymised_at = ${nowMs},
            updated_at = ${nowMs}
        WHERE anonymised_at IS NULL
          AND submission_id IN (
            SELECT s.id FROM submissions s
            JOIN events e ON e.id = s.event_id
            WHERE (e.recurrence_json IS NULL AND e.end_at < ${anonCutoff})
               OR (e.recurrence_json IS NOT NULL AND substr(s.occurrence_key, 1, 10) < ${anonCutoffDate})
          )`,
  );

  await db.run(
    sql`UPDATE submissions
        SET user_id = NULL,
            email = NULL,
            phone = NULL,
            sender_name = NULL,
            tx_ref = NULL,
            church_label = NULL,
            updated_at = ${nowMs}
        WHERE (user_id IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL OR sender_name IS NOT NULL OR tx_ref IS NOT NULL OR church_label IS NOT NULL)
          AND event_id IN (
            SELECT e.id FROM events e
            WHERE (e.recurrence_json IS NULL AND e.end_at < ${anonCutoff})
               OR (e.recurrence_json IS NOT NULL
                   AND submissions.occurrence_key GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
                   AND substr(submissions.occurrence_key, 1, 10) < ${anonCutoffDate})
          )`,
  );

  // 5. Delete flyers of non-recurring events or ended recurring series more than 12 months ago
  const flyerBudget = MAX_KV_DELETES_PER_SWEEP - kvDeletes;
  if (flyerBudget > 0) {
    const flyerCutoff = nowMs - FLYER_RETENTION_DAYS * MS_PER_DAY;
    const flyerCutoffDate = new Date(flyerCutoff).toISOString().slice(0, 10);
    const oldFlyerEvents = await db
      .select({ id: events.id, flyerKey: events.flyerKey })
      .from(events)
      .where(
        and(
          isNotNull(events.flyerKey),
          sql`${events.flyerKey} LIKE 'flyer/%'`,
          sql`(
            (${events.recurrenceJson} IS NULL AND ${events.endAt} < ${flyerCutoff})
            OR (${events.recurrenceJson} IS NOT NULL AND ${events.seriesEndDate} IS NOT NULL AND ${events.seriesEndDate} < ${flyerCutoffDate})
          )`,
        ),
      )
      .limit(flyerBudget + 1);

    if (oldFlyerEvents.length > flyerBudget) hasMore = true;
    for (const ev of oldFlyerEvents.slice(0, flyerBudget)) {
      if (!ev.flyerKey || !ev.flyerKey.startsWith('flyer/')) continue;
      await db
        .update(events)
        .set({ flyerKey: null, updatedAt: nowMs })
        .where(and(eq(events.id, ev.id), eq(events.flyerKey, ev.flyerKey)));

      const stillUsed = await db
        .select({ id: events.id })
        .from(events)
        .where(eq(events.flyerKey, ev.flyerKey))
        .limit(1)
        .get();

      if (!stillUsed) {
        await deleteStoredFile(kv, db, ev.flyerKey);
        kvDeletes++;
      }
    }
  } else {
    hasMore = true;
  }

  // 6. Delete sent, dropped, or expired queued emails (containing recipient addresses and private links) after 7 days
  const emailQueueCutoff = nowMs - EMAIL_QUEUE_RETENTION_DAYS * MS_PER_DAY;
  await db
    .delete(emailQueue)
    .where(
      or(
        and(isNotNull(emailQueue.sentAt), lt(emailQueue.sentAt, emailQueueCutoff)),
        and(isNotNull(emailQueue.droppedAt), lt(emailQueue.droppedAt, emailQueueCutoff)),
        lt(emailQueue.expiresAt, emailQueueCutoff),
      ),
    );

  // 7. Delete unreferenced flyers uploaded >24h ago (abandoned or replaced uploads)
  const orphanBudget = MAX_KV_DELETES_PER_SWEEP - kvDeletes;
  if (orphanBudget > 0) {
    const orphanFlyerCutoff = nowMs - MS_PER_DAY;
    const orphanFlyers = await db
      .select({ key: storedFiles.key })
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.kind, 'flyer'),
          lt(storedFiles.createdAt, orphanFlyerCutoff),
          sql`NOT EXISTS (SELECT 1 FROM events e WHERE e.flyer_key = ${storedFiles.key})`,
        ),
      )
      .limit(orphanBudget + 1);

    if (orphanFlyers.length > orphanBudget) hasMore = true;
    for (const f of orphanFlyers.slice(0, orphanBudget)) {
      await deleteStoredFile(kv, db, f.key);
      kvDeletes++;
    }
  } else {
    hasMore = true;
  }

  // 8. Prune completed jobs older than 30 days
  const jobsCutoff = nowMs - 30 * MS_PER_DAY;
  await db.delete(jobs).where(and(isNotNull(jobs.doneAt), lt(jobs.doneAt, jobsCutoff)));

  // 9. Prune stale rate-limit windows older than 2 days
  const rateLimitCutoff = nowMs - 2 * MS_PER_DAY;
  await db.delete(appRateLimits).where(lt(appRateLimits.windowStart, rateLimitCutoff));

  return hasMore;
}
