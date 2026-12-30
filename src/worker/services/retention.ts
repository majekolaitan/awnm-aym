import { and, isNotNull, lt, eq, sql } from 'drizzle-orm';
import {
  ATTENDEE_ANONYMISE_DAYS,
  AUDIT_RETENTION_DAYS,
  FLYER_RETENTION_DAYS,
  NOTIFICATION_RETENTION_DAYS,
} from '../../shared/constants';
import type { AppDb } from '../db';
import {
  auditLog,
  events,
  notifications,
  storedFiles,
  submissions,
} from '../db/schema';
import { deleteStoredFile } from './files';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Daily retention & NDPA 2023 cleanup sweep.
 * Safe to run repeatedly; deletes small batches to stay inside CPU/query limits.
 */
export async function runRetentionSweep(db: AppDb, kv: KVNamespace, nowMs: number): Promise<void> {
  // 1. Delete expired receipts (90 days after event)
  const expiredFiles = await db
    .select({ key: storedFiles.key })
    .from(storedFiles)
    .where(and(isNotNull(storedFiles.deleteAfter), lt(storedFiles.deleteAfter, nowMs)))
    .limit(20);

  for (const f of expiredFiles) {
    await deleteStoredFile(kv, db, f.key);
    await db
      .update(submissions)
      .set({ receiptKey: null, receiptContentType: null, updatedAt: nowMs })
      .where(eq(submissions.receiptKey, f.key));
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

  // 5. Delete flyers of non-recurring events or ended recurring series more than 12 months ago
  const flyerCutoff = nowMs - FLYER_RETENTION_DAYS * MS_PER_DAY;
  const flyerCutoffDate = new Date(flyerCutoff).toISOString().slice(0, 10);
  const oldFlyerEvents = await db
    .select({ id: events.id, flyerKey: events.flyerKey })
    .from(events)
    .where(
      and(
        isNotNull(events.flyerKey),
        sql`(
          (${events.recurrenceJson} IS NULL AND ${events.endAt} < ${flyerCutoff})
          OR (${events.recurrenceJson} IS NOT NULL AND ${events.seriesEndDate} IS NOT NULL AND ${events.seriesEndDate} < ${flyerCutoffDate})
        )`,
      ),
    )
    .limit(10);

  for (const ev of oldFlyerEvents) {
    if (ev.flyerKey) {
      await deleteStoredFile(kv, db, ev.flyerKey);
      await db
        .update(events)
        .set({ flyerKey: null, updatedAt: nowMs })
        .where(eq(events.id, ev.id));
    }
  }
}
