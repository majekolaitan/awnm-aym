import { DurableObject } from 'cloudflare:workers';
import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { APP_TIMEZONE, REMINDER_OPTIONS } from '../../shared/constants';
import { formatDateTime, lagosLocalToUtcMs, toZoneDate } from '../../shared/format';
import { getDefaultFeedUnitIds } from '../../shared/permissions';
import { expand } from '../../shared/recurrence';
import type { PublicEvent, Unit, UnitLevel } from '../../shared/types';
import { getDb, type AppDb } from '../db';
import {
  assignments,
  emailQueue,
  events,
  follows,
  jobs,
  profiles,
  pushSubscriptions,
  submissions,
  units,
  usageCounters,
} from '../db/schema';
import type { Env } from '../env';
import { utcDayKey } from '../services/crypto';
import { canSendEmailNow, sendBrevoEmail } from '../services/email';
import { loadEventsWithFamiliesAndExceptions, mapPublicEvent } from '../services/events';
import { createNotification, enqueueJob } from '../services/notify';
import { sendWebPushToSub } from '../services/push';
import { runRetentionSweep } from '../services/retention';

const BATCH_SIZE = 40;
const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export class SenderDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/wake' && request.method === 'POST') {
      await this.ctx.storage.setAlarm(Date.now() + 250);
      return Response.json({ ok: true });
    }
    return new Response('Not found', { status: 404 });
  }

  override async alarm(): Promise<void> {
    const db = getDb(this.env.DB);
    const now = Date.now();
    let hasMoreWork = false;

    // 1. Expire unpaid holds past holdExpiresAt (skip hidden events)
    await this.expireOverdueHolds(db, now);

    // 2. Warn holders with holds >= 24h ending within 12h
    await this.sendHoldExpiryWarnings(db, now);

    // 3. Process due reminder creation for upcoming occurrences (next 8 days)
    await this.createDueReminders(db, now);

    // 4. Process up to BATCH_SIZE queued push jobs
    const moreJobs = await this.processJobsBatch(db, now);
    if (moreJobs) hasMoreWork = true;

    // 5. Process up to BATCH_SIZE queued emails respecting daily caps
    const moreEmails = await this.processEmailBatch(db, now);
    if (moreEmails) hasMoreWork = true;

    // 6. Run retention sweep once per UTC day
    const day = utcDayKey(now);
    const lastSweep = await this.ctx.storage.get<string>('lastRetentionDay');
    if (lastSweep !== day) {
      await runRetentionSweep(db, this.env.FILES, now);
      await this.ctx.storage.put('lastRetentionDay', day);
    }

    // Track last run time
    await db
      .insert(usageCounters)
      .values({ day: 'global', counter: 'last_job_run_at', value: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [usageCounters.day, usageCounters.counter],
        set: { value: now, updatedAt: now },
      });

    if (hasMoreWork) {
      await this.ctx.storage.setAlarm(Date.now() + 1000);
    }
  }

  private async expireOverdueHolds(db: AppDb, now: number): Promise<void> {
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
      .limit(BATCH_SIZE);

    for (const sub of expired) {
      await db
        .update(submissions)
        .set({ status: 'expired', updatedAt: now })
        .where(and(eq(submissions.id, sub.id), eq(submissions.status, 'pending_payment')));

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
  }

  private async sendHoldExpiryWarnings(db: AppDb, now: number): Promise<void> {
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
      .limit(BATCH_SIZE);

    for (const row of due) {
      await db
        .update(submissions)
        .set({ holdRemindedAt: now, updatedAt: now })
        .where(eq(submissions.id, row.id));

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
  }

  private async createDueReminders(db: AppDb, now: number): Promise<void> {
    const windowEnd = now + 8 * MS_PER_DAY;
    const pageSize = 50;
    const savedOffset = (await this.ctx.storage.get<number>('reminderScanOffset')) ?? 0;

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
      if (savedOffset > 0) await this.ctx.storage.put('reminderScanOffset', 0);
      return;
    }

    const nextOffset = activeEvents.length === pageSize ? savedOffset + pageSize : 0;
    await this.ctx.storage.put('reminderScanOffset', nextOffset);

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
  }

  private async processJobsBatch(db: AppDb, now: number): Promise<boolean> {
    const dueJobs = await db
      .select()
      .from(jobs)
      .where(and(isNull(jobs.doneAt), lte(jobs.runAt, now)))
      .orderBy(asc(jobs.runAt))
      .limit(5);

    if (dueJobs.length === 0) return false;

    for (const job of dueJobs) {
      const payload = JSON.parse(job.payloadJson) as {
        eventId?: string;
        familyId?: string;
        unitId?: string;
        userId?: string;
        occurrenceKey?: string;
        title?: string;
        body?: string;
        link?: string;
      };

      const targetSubs = await this.findTargetPushSubscriptions(db, job.type, payload);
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
      if (job.position === 0 && job.type === 'reminder' && payload.eventId && payload.occurrenceKey) {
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
        await sendWebPushToSub(this.env, db, sub, {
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

  private async findTargetPushSubscriptions(
    db: AppDb,
    jobType: string,
    payload: {
      eventId?: string;
      familyId?: string;
      unitId?: string;
      userId?: string;
      occurrenceKey?: string;
    },
  ): Promise<Array<{ id: string; endpoint: string; p256dh: string; auth: string }>> {
    const filterByPref = async (
      rows: Array<{ id: string; endpoint: string; p256dh: string; auth: string; userId: string | null }>,
      prefKey: 'prefReminders' | 'prefNewEvents' | 'prefChanges' | 'prefPayments' | null,
    ) => {
      if (!prefKey || rows.length === 0) {
        return rows.map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth }));
      }
      const prefRows = await db.select().from(profiles);
      const prefMap = new Map(prefRows.map((p) => [p.userId, p]));
      return rows
        .filter((r) => {
          if (!r.userId) return true; // Guest push opt-ins always receive subscribed notifications
          const p = prefMap.get(r.userId);
          return p ? p[prefKey] : true;
        })
        .map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth }));
    };

    if (jobType === 'reminder' || jobType === 'event_changed') {
      const seenEndpoints = new Set<string>();
      const out: Array<{ id: string; endpoint: string; p256dh: string; auth: string; userId: string | null }> = [];

      if (payload.familyId) {
        const followerRows = await db
          .select({
            id: pushSubscriptions.id,
            endpoint: pushSubscriptions.endpoint,
            p256dh: pushSubscriptions.p256dh,
            auth: pushSubscriptions.auth,
            userId: pushSubscriptions.userId,
          })
          .from(follows)
          .innerJoin(
            pushSubscriptions,
            or(
              and(sql`${follows.userId} IS NOT NULL`, eq(follows.userId, pushSubscriptions.userId)),
              and(sql`${follows.deviceId} IS NOT NULL`, eq(follows.deviceId, pushSubscriptions.deviceId)),
            ),
          )
          .where(eq(follows.familyId, payload.familyId));

        for (const r of followerRows) {
          if (!seenEndpoints.has(r.endpoint)) {
            seenEndpoints.add(r.endpoint);
            out.push(r);
          }
        }
      }

      if (payload.eventId) {
        const regRows = await db
          .select({
            id: pushSubscriptions.id,
            endpoint: pushSubscriptions.endpoint,
            p256dh: pushSubscriptions.p256dh,
            auth: pushSubscriptions.auth,
            userId: pushSubscriptions.userId,
          })
          .from(submissions)
          .innerJoin(pushSubscriptions, eq(submissions.userId, pushSubscriptions.userId))
          .where(
            payload.occurrenceKey
              ? and(
                  eq(submissions.eventId, payload.eventId),
                  eq(submissions.occurrenceKey, payload.occurrenceKey),
                  sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
                )
              : and(
                  eq(submissions.eventId, payload.eventId),
                  sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
                ),
          );

        for (const r of regRows) {
          if (!seenEndpoints.has(r.endpoint)) {
            seenEndpoints.add(r.endpoint);
            out.push(r);
          }
        }
      }

      return filterByPref(out, jobType === 'reminder' ? 'prefReminders' : 'prefChanges');
    }

    if (jobType === 'new_event_push' && payload.unitId) {
      const allUnits = (await db.select().from(units)).map((u) => ({
        id: u.id,
        level: u.level as UnitLevel,
        name: u.name,
        parentId: u.parentId,
        active: u.active,
      })) as Unit[];
      const allProfiles = await db.select().from(profiles);
      const allAssignments = await db.select().from(assignments);
      const assignByUser = new Map<string, typeof allAssignments>();
      for (const a of allAssignments) {
        const list = assignByUser.get(a.userId) ?? [];
        list.push(a);
        assignByUser.set(a.userId, list);
      }

      const eligibleUserIds = new Set<string>();
      for (const p of allProfiles) {
        if (!p.prefNewEvents) continue;
        const feed = getDefaultFeedUnitIds(
          allUnits,
          p.districtId,
          p.churchId,
          (assignByUser.get(p.userId) ?? []).map((a) => ({
            unitId: a.unitId,
            role: a.role as 'church_leader' | 'district_leader' | 'zonal_leader' | 'mission_admin',
          })),
          false,
        );
        if (feed.has(payload.unitId)) eligibleUserIds.add(p.userId);
      }

      const subs = await db
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
          userId: pushSubscriptions.userId,
        })
        .from(pushSubscriptions);

      return subs
        .filter((s) => s.userId !== null && eligibleUserIds.has(s.userId))
        .map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth }));
    }

    if (jobType === 'proof_submitted' && payload.unitId) {
      const rows = await db
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
          userId: pushSubscriptions.userId,
        })
        .from(assignments)
        .innerJoin(pushSubscriptions, eq(assignments.userId, pushSubscriptions.userId))
        .where(eq(assignments.unitId, payload.unitId));
      return filterByPref(rows, 'prefPayments');
    }

    if (jobType === 'event_bank_changed' && payload.eventId) {
      const rows = await db
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
          userId: pushSubscriptions.userId,
        })
        .from(submissions)
        .innerJoin(pushSubscriptions, eq(submissions.userId, pushSubscriptions.userId))
        .where(
          and(
            eq(submissions.eventId, payload.eventId),
            eq(submissions.status, 'pending_payment'),
          ),
        );
      return filterByPref(rows, 'prefPayments');
    }

    if (
      (jobType === 'person_push' ||
        jobType === 'hold_warning' ||
        jobType === 'hold_expired' ||
        jobType === 'payment_update') &&
      payload.userId
    ) {
      const rows = await db
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
          userId: pushSubscriptions.userId,
        })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, payload.userId));
      return filterByPref(rows, 'prefPayments');
    }

    return [];
  }

  private async processEmailBatch(db: AppDb, now: number): Promise<boolean> {
    // Drop stale queued emails older than 72 hours
    await db
      .update(emailQueue)
      .set({ droppedAt: now, updatedAt: now })
      .where(
        and(
          isNull(emailQueue.sentAt),
          isNull(emailQueue.droppedAt),
          lte(emailQueue.expiresAt, now),
        ),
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

      const res = await sendBrevoEmail(this.env, db, {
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
}
