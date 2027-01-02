import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { APP_TIMEZONE, REMINDER_OPTIONS } from '../../../shared/constants';
import { formatDateTime, lagosLocalToUtcMs, toZoneDate } from '../../../shared/format';
import { expand } from '../../../shared/recurrence';
import type { PublicEvent } from '../../../shared/types';
import type { AppDb } from '../../db';
import { events, jobs, submissions } from '../../db/schema';
import { loadEventsWithFamiliesAndExceptions, mapPublicEvent } from '../../services/events';
import { createNotification, enqueueJob } from '../../services/notify';

const BATCH_SIZE = 5;
const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export async function expireOverdueHolds(db: AppDb, now: number): Promise<boolean> {
  const expired = await db
    .select({
      id: submissions.id,
      eventId: submissions.eventId,
      userId: submissions.userId,
      paymentRef: submissions.paymentRef,
      eventTitle: events.title,
      eventStatus: events.status,
    })
    .from(submissions)
    .innerJoin(events, eq(submissions.eventId, events.id))
    .where(
      and(
        eq(submissions.status, 'pending_payment'),
        eq(events.status, 'published'),
        sql`${submissions.holdExpiresAt} IS NOT NULL AND ${submissions.holdExpiresAt} <= ${now}`,
      ),
    )
    .limit(BATCH_SIZE + 1);

  const hasMore = expired.length > BATCH_SIZE;
  const batch = expired.slice(0, BATCH_SIZE);

  for (const sub of batch) {
    const updated = await db
      .update(submissions)
      .set({ status: 'expired', updatedAt: now })
      .where(and(eq(submissions.id, sub.id), eq(submissions.status, 'pending_payment')))
      .returning({ id: submissions.id })
      .get();
    if (!updated) continue;

    if (sub.userId) {
      await createNotification(db, {
        audienceType: 'person',
        audienceId: sub.userId,
        type: 'hold_expired',
        title: 'Payment hold expired',
        body: `Your reservation ${sub.paymentRef} for ${sub.eventTitle} expired without proof of payment.`,
        link: '/tickets',
      });
      await enqueueJob(db, {
        dedupeKey: `hold_exp_push:${sub.id}`,
        type: 'hold_expired',
        payload: {
          userId: sub.userId,
          title: 'Payment hold expired',
          body: `Your reservation ${sub.paymentRef} for ${sub.eventTitle} expired without proof of payment.`,
          link: '/tickets',
        },
      });
    }
  }

  return hasMore;
}

export async function sendHoldExpiryWarnings(db: AppDb, now: number): Promise<boolean> {
  const warnThreshold = now + 12 * MS_PER_HOUR;
  const due = await db
    .select({
      id: submissions.id,
      userId: submissions.userId,
      paymentRef: submissions.paymentRef,
      holdExpiresAt: submissions.holdExpiresAt,
      eventTitle: events.title,
      holdHours: events.regHoldHours,
    })
    .from(submissions)
    .innerJoin(events, eq(submissions.eventId, events.id))
    .where(
      and(
        eq(submissions.status, 'pending_payment'),
        eq(events.status, 'published'),
        isNull(submissions.holdRemindedAt),
        sql`${events.regHoldHours} >= 24`,
        sql`${submissions.holdExpiresAt} IS NOT NULL AND ${submissions.holdExpiresAt} > ${now} AND ${submissions.holdExpiresAt} <= ${warnThreshold}`,
      ),
    )
    .limit(BATCH_SIZE + 1);

  const hasMore = due.length > BATCH_SIZE;
  const batch = due.slice(0, BATCH_SIZE);

  for (const row of batch) {
    const updated = await db
      .update(submissions)
      .set({ holdRemindedAt: now, updatedAt: now })
      .where(
        and(
          eq(submissions.id, row.id),
          eq(submissions.status, 'pending_payment'),
          isNull(submissions.holdRemindedAt),
        ),
      )
      .returning({ id: submissions.id })
      .get();
    if (!updated) continue;

    if (row.userId && row.holdExpiresAt) {
      await createNotification(db, {
        audienceType: 'person',
        audienceId: row.userId,
        type: 'hold_warning',
        title: 'Payment hold ending soon',
        body: `Upload proof for ${row.eventTitle} (${row.paymentRef}) before ${formatDateTime(row.holdExpiresAt)}.`,
        link: '/tickets',
      });
      await enqueueJob(db, {
        dedupeKey: `hold_warn_push:${row.id}`,
        type: 'hold_warning',
        payload: {
          userId: row.userId,
          title: 'Payment hold ending soon',
          body: `Upload proof for ${row.eventTitle} (${row.paymentRef}) before ${formatDateTime(row.holdExpiresAt)}.`,
          link: '/tickets',
        },
      });
    }
  }

  return hasMore;
}

export async function createDueReminders(
  db: AppDb,
  storage: DurableObjectStorage,
  now: number,
): Promise<boolean> {
  const windowEnd = now + 8 * MS_PER_DAY;
  const pageSize = 50;
  const savedOffset = (await storage.get<number>('reminderScanOffset')) ?? 0;

  const activeEvents = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.status, 'published'),
        or(
          sql`${events.recurrenceJson} IS NOT NULL`,
          and(sql`${events.endAt} >= ${now}`, lte(events.startAt, windowEnd)),
        ),
      ),
    )
    .orderBy(asc(events.id))
    .limit(pageSize)
    .offset(savedOffset);

  if (activeEvents.length === 0) {
    if (savedOffset > 0) await storage.put('reminderScanOffset', 0);
    return false;
  }

  const nextOffset = activeEvents.length === pageSize ? savedOffset + pageSize : 0;
  await storage.put('reminderScanOffset', nextOffset);

  const related = await loadEventsWithFamiliesAndExceptions(db, activeEvents);

  for (const row of activeEvents) {
    const rel = related.get(row.id);
    if (!rel) continue;
    const ev: PublicEvent = mapPublicEvent(row, rel.fam, rel.excs);
    const publishedBaseline = row.notifiedAt ?? row.createdAt;
    const occs = expand(ev, ev.exceptions, now, windowEnd).filter((o) => !o.cancelled);

    for (const occ of occs) {
      const scheduledSlots = new Set<string>();
      for (const offset of ev.reminders) {
        let triggerAt: number;
        let slotKey: string = offset;
        if (occ.allDay) {
          const d = toZoneDate(occ.startAt, APP_TIMEZONE);
          const sixPmDayBefore = lagosLocalToUtcMs(
            d.getFullYear(),
            d.getMonth() + 1,
            d.getDate() - 1,
            18,
            0,
          );
          triggerAt = offset === '7d' ? sixPmDayBefore - 6 * MS_PER_DAY : sixPmDayBefore;
          // Deduplicate all-day 1d/3h/1h into one day-before 6pm reminder
          slotKey = offset === '7d' ? 'allday_7d' : 'allday_1d';
        } else {
          const opt = REMINDER_OPTIONS.find((o) => o.value === offset);
          triggerAt = occ.startAt - (opt?.ms ?? MS_PER_HOUR);
        }

        if (scheduledSlots.has(slotKey)) continue;
        scheduledSlots.add(slotKey);

        // Skip offsets already past at publishing (Spec §12) or older than 30 minutes
        if (triggerAt < publishedBaseline) continue;
        if (triggerAt > now || triggerAt < now - 30 * 60 * 1000) continue;

        const dedupeKey = `rem:${ev.id}:${occ.occurrenceKey}:${slotKey}`;
        const existing = await db
          .select({ id: jobs.id })
          .from(jobs)
          .where(eq(jobs.dedupeKey, dedupeKey))
          .get();
        if (existing) continue;

        await db
          .insert(jobs)
          .values({
            id: `rem_${crypto.randomUUID().slice(0, 12)}`,
            dedupeKey,
            type: 'reminder',
            payloadJson: JSON.stringify({
              eventId: ev.id,
              familyId: ev.familyId,
              occurrenceKey: occ.occurrenceKey,
              title: occ.title,
              body: `${formatDateTime(occ.startAt, APP_TIMEZONE, !occ.allDay)}${occ.venue ? ` · ${occ.venue}` : ''}`,
              link: `/e/${ev.slug}-${ev.code}?d=${occ.date}`,
            }),
            runAt: now,
            position: 0,
            attempts: 0,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing({ target: jobs.dedupeKey });
      }
    }
  }

  return nextOffset > 0;
}