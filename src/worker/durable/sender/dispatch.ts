import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm';
import type { AppDb } from '../../db';
import { emailQueue, jobs } from '../../db/schema';
import type { Env } from '../../env';
import { canSendEmailNow, sendBrevoEmail } from '../../services/email';
import { createNotification } from '../../services/notify';
import { sendWebPushToSub } from '../../services/push';
import { findTargetPushSubscriptions, type JobTargetPayload } from './push-targets';

const BATCH_SIZE = 40;

interface JobPayload extends JobTargetPayload {
  title?: string;
  body?: string;
  link?: string;
}

export async function processJobsBatch(env: Env, db: AppDb, now: number): Promise<boolean> {
  const dueJobs = await db
    .select()
    .from(jobs)
    .where(and(isNull(jobs.doneAt), lte(jobs.runAt, now)))
    .orderBy(asc(jobs.runAt))
    .limit(5);

  if (dueJobs.length === 0) return false;

  for (const job of dueJobs) {
    const payload = JSON.parse(job.payloadJson) as JobPayload;
    const targetSubs = await findTargetPushSubscriptions(db, job.type, payload);
    const slice = targetSubs.slice(job.position, job.position + BATCH_SIZE);

    // Persist cursor BEFORE sending so a crash cannot double-send
    const nextPos = job.position + slice.length;
    const finished = nextPos >= targetSubs.length;

    await db
      .update(jobs)
      .set({
        position: nextPos,
        doneAt: finished ? now : null,
        attempts: job.attempts + 1,
        updatedAt: now,
      })
      .where(eq(jobs.id, job.id));

    // On first batch of a reminder, write one shared in-app notification row
    if (
      job.position === 0 &&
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

    for (const sub of slice) {
      await sendWebPushToSub(env, db, sub, {
        title: payload.title ?? 'AY Events',
        body: payload.body ?? '',
        url: payload.link ?? '/',
        tag: job.dedupeKey,
      });
    }

    if (!finished) return true;
  }

  return dueJobs.length === 5;
}

export async function processEmailBatch(env: Env, db: AppDb, now: number): Promise<boolean> {
  // Drop stale queued emails older than 72 hours
  await db
    .update(emailQueue)
    .set({ droppedAt: now, updatedAt: now })
    .where(
      and(isNull(emailQueue.sentAt), isNull(emailQueue.droppedAt), lte(emailQueue.expiresAt, now)),
    );

  const pending = await db
    .select()
    .from(emailQueue)
    .where(and(isNull(emailQueue.sentAt), isNull(emailQueue.droppedAt)))
    .orderBy(
      sql`CASE WHEN ${emailQueue.priority} = 'transactional' THEN 0 ELSE 1 END`,
      asc(emailQueue.createdAt),
    )
    .limit(BATCH_SIZE);

  if (pending.length === 0) return false;

  for (const item of pending) {
    const priority = item.priority === 'transactional' ? 'transactional' : 'other';
    const allowed = await canSendEmailNow(db, priority);
    if (!allowed) continue;

    const res = await sendBrevoEmail(env, db, {
      toEmail: item.toEmail,
      subject: item.subject,
      htmlBody: item.htmlBody,
      textBody: item.textBody,
      priority,
    });

    if (res.ok) {
      await db
        .update(emailQueue)
        .set({ sentAt: Date.now(), attempts: item.attempts + 1, updatedAt: Date.now() })
        .where(eq(emailQueue.id, item.id));
    } else if (res.status === 'capped') {
      break;
    } else {
      await db
        .update(emailQueue)
        .set({
          attempts: item.attempts + 1,
          lastError: res.error ?? 'Send error',
          updatedAt: Date.now(),
        })
        .where(eq(emailQueue.id, item.id));
    }
  }

  return pending.length === BATCH_SIZE;
}