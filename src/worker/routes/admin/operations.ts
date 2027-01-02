import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  CATALOGUE_GZIP_LIMIT_BYTES,
  EMAIL_LIMIT_CODES,
  KV_TOTAL_LIMIT_BYTES,
} from '../../../shared/constants';
import { jsonError, type AppEnv } from '../../auth/middleware';
import {
  assignments,
  auditLog,
  emailQueue,
  events,
  exceptions,
  jobs,
  submissions,
  units,
  usageCounters,
  user as userTable,
} from '../../db/schema';
import { writeAudit } from '../../services/audit';
import { utcDayKey } from '../../services/crypto';
import { enqueueEmail, getDailyEmailCounts, renderEmailHtml } from '../../services/email';
import { getKvBytesUsed } from '../../services/files';
import { createNotification, refreshCatalogue, wakeSender } from '../../services/notify';
import { computeHoldExpiry, resolveOccurrenceSnapshot } from '../../services/events';

export const operationAdminRoutes = new Hono<AppEnv>();

// Hide or unhide any event (D9; unhide grants unpaid registrations a fresh full hold)
operationAdminRoutes.post('/events/:id/hide', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as { hidden?: boolean; reason?: string };

  const ev = await db.select().from(events).where(eq(events.id, id)).get();
  if (!ev) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const now = Date.now();
  const hide = body.hidden !== false;
  const reason = (body.reason ?? '').trim().slice(0, 300);

  let restoredStatus: 'draft' | 'published' | 'cancelled' = 'draft';

  if (hide) {
    if (!reason) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide a reason for hiding this event.');
    }
    if (ev.status === 'hidden') {
      return jsonError(c, 409, 'CONFLICT', 'This event is already hidden.');
    }

    const res = await c.env.DB.prepare(
      `UPDATE events
       SET pre_hide_status = status,
           status = 'hidden',
           hidden_reason = ?,
           version = version + 1,
           updated_at = ?
       WHERE id = ? AND status != 'hidden'`,
    )
      .bind(reason, now, id)
      .run();
    if (!res.meta.changes) {
      return jsonError(c, 409, 'CONFLICT', 'This event is already hidden.');
    }
  } else {
    if (ev.status !== 'hidden') {
      return jsonError(c, 409, 'CONFLICT', 'This event is not hidden.');
    }

    restoredStatus =
      ev.preHideStatus === 'draft' ||
      ev.preHideStatus === 'published' ||
      ev.preHideStatus === 'cancelled'
        ? ev.preHideStatus
        : ev.cancelledReason
          ? 'cancelled'
          : 'draft';

    const res = await c.env.DB.prepare(
      `UPDATE events
       SET status = ?,
           pre_hide_status = NULL,
           hidden_reason = NULL,
           version = version + 1,
           updated_at = ?
       WHERE id = ? AND status = 'hidden' AND version = ?`,
    )
      .bind(restoredStatus, now, id, ev.version)
      .run();
    if (!res.meta.changes) {
      return jsonError(
        c,
        409,
        'CONFLICT',
        'This event was changed by someone else. Reload and try again.',
      );
    }

    if (restoredStatus === 'published' && ev.regHoldHours) {
      const pendingSubs = await db
        .select({ occurrenceKey: submissions.occurrenceKey })
        .from(submissions)
        .where(and(eq(submissions.eventId, id), eq(submissions.status, 'pending_payment')));

      if (pendingSubs.length > 0) {
        const excRows = await db
          .select()
          .from(exceptions)
          .where(eq(exceptions.eventId, id));
        const excMap = new Map(excRows.map((ex) => [ex.occurrenceKey, ex]));

        const holdByOcc = new Map<string, number>();
        for (const s of pendingSubs) {
          if (!holdByOcc.has(s.occurrenceKey)) {
            const resolved = resolveOccurrenceSnapshot(
              ev,
              excMap.get(s.occurrenceKey),
              s.occurrenceKey,
            );
            const computedHold = computeHoldExpiry({
              now,
              holdHours: ev.regHoldHours,
              occStart: resolved.startAt,
              occEnd: resolved.endAt,
              closesAt: ev.recurrenceJson ? resolved.startAt : ev.regClosesAt,
            });
            if (resolved.endAt > now) {
              holdByOcc.set(
                s.occurrenceKey,
                computedHold ?? now + ev.regHoldHours * 60 * 60 * 1000,
              );
            }
          }
        }

        if (holdByOcc.size > 0) {
          const holdMapJson = JSON.stringify(Object.fromEntries(holdByOcc));
          try {
            await c.env.DB.prepare(
              `UPDATE submissions
               SET hold_expires_at = CAST(json_extract(?, '$."' || occurrence_key || '"') AS INTEGER),
                   hold_reminded_at = NULL,
                   updated_at = ?
               WHERE event_id = ?
                 AND status = 'pending_payment'
                 AND json_type(?, '$."' || occurrence_key || '"') IS NOT NULL`,
            )
              .bind(holdMapJson, now, id, holdMapJson)
              .run();
          } catch (err) {
            console.error('Failed to refresh payment holds after unhide:', err);
          }
        }
      }
    }
  }

  const restoreNotice =
    restoredStatus === 'published'
      ? ev.regHoldHours
        ? 'This event is visible again. Unpaid registrations received a fresh payment hold.'
        : 'This event is visible again.'
      : `This event was restored to ${restoredStatus} status.`;

  const unitRow = await db
    .select({ level: units.level })
    .from(units)
    .where(eq(units.id, ev.unitId))
    .get();
  const isHigherUnit = Boolean(
    unitRow && (unitRow.level === 'gc' || unitRow.level === 'division' || unitRow.level === 'union'),
  );
  const directLeaders = await db
    .select({ email: userTable.email })
    .from(assignments)
    .innerJoin(userTable, eq(assignments.userId, userTable.id))
    .where(eq(assignments.unitId, ev.unitId));
  const notifyMissionAdmins = isHigherUnit || directLeaders.length === 0;

  await createNotification(db, {
    audienceType: notifyMissionAdmins ? 'mission_admins' : 'unit_leaders',
    audienceId: notifyMissionAdmins ? 'all' : ev.unitId,
    type: hide ? 'event_hidden' : 'event_unhidden',
    title: hide ? `Event hidden: ${ev.title}` : `Event restored: ${ev.title}`,
    body: hide ? reason : restoreNotice,
    link: `/manage/events/${ev.id}`,
  });

  // Email unit leaders (or Mission admins for higher/leaderless units) when hidden or unhidden
  const leaderEmails = notifyMissionAdmins
    ? await db
        .select({ email: userTable.email })
        .from(assignments)
        .innerJoin(userTable, eq(assignments.userId, userTable.id))
        .where(eq(assignments.role, 'mission_admin'))
    : directLeaders;
  for (const leader of leaderEmails) {
    const subject = hide ? `Event hidden: ${ev.title}` : `Event restored: ${ev.title}`;
    const msg = hide
      ? `Your event "${ev.title}" was hidden by a Mission admin. Reason: ${reason}`
      : `Your event "${ev.title}" was restored by a Mission admin. ${restoreNotice}`;
    await enqueueEmail(db, {
      dedupeKey: `ev_vis:${ev.id}:${hide ? 'hide' : 'unhide'}:${leader.email}:${now}`,
      priority: 'transactional',
      toEmail: leader.email,
      subject,
      htmlBody: renderEmailHtml({
        title: subject,
        bodyParagraphs: [msg],
        ctaLabel: 'Open Manage',
        ctaUrl: `${c.get('origin')}/manage/events/${ev.id}`,
      }),
      textBody: msg,
    });
  }

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: hide ? 'event_hidden' : 'event_unhidden',
    targetType: 'event',
    targetId: id,
    details: hide
      ? `From ${ev.status}: ${reason}`
      : `Restored to ${restoredStatus} by Mission admin`,
  });

  c.executionCtx.waitUntil(
    (async () => {
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );
  return c.json({ ok: true, status: hide ? 'hidden' : restoredStatus });
});

// Audit log (latest 200)
operationAdminRoutes.get('/audit', async (c) => {
  const db = c.get('db');
  const rows = await db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(200);
  return c.json({ entries: rows });
});

// Usage limits panel (amber at 70%, red at 90%)
operationAdminRoutes.get('/usage', async (c) => {
  const db = c.get('db');
  const day = utcDayKey();
  const emails = await getDailyEmailCounts(db, day);
  const kvBytesUsed = await getKvBytesUsed(db);

  const catStub = c.env.CATALOGUE.get(c.env.CATALOGUE.idFromName('singleton'));
  const catRes = await catStub.fetch('https://internal/stats');
  const catStats = (await catRes.json().catch(() => ({ gzipBytes: 0 }))) as { gzipBytes: number };

  const failedRow = await db
    .select({ count: sql<number>`count(*)` })
    .from(jobs)
    .where(sql`${jobs.doneAt} IS NULL AND ${jobs.attempts} >= 3`)
    .get();

  const exhaustedEmailRow = await db
    .select({ count: sql<number>`count(*)` })
    .from(emailQueue)
    .where(
      sql`${emailQueue.sentAt} IS NULL AND ${emailQueue.droppedAt} IS NULL AND ${emailQueue.attempts} >= 5`,
    )
    .get();

  const staleInFlightCutoff = Date.now() - 10 * 60 * 1000;
  const staleInFlightRow = await db
    .select({ count: sql<number>`count(*)` })
    .from(emailQueue)
    .where(
      sql`${emailQueue.sentAt} IS NULL AND ${emailQueue.droppedAt} IS NULL AND ${emailQueue.lastError} = 'in_flight' AND ${emailQueue.updatedAt} < ${staleInFlightCutoff}`,
    )
    .get();

  const exhaustedEmailsCount = Number(exhaustedEmailRow?.count ?? 0);
  const staleInFlightEmailsCount = Number(staleInFlightRow?.count ?? 0);
  const failedPushJobsCount = Number(failedRow?.count ?? 0);

  const lastRunRow = await db
    .select({ value: usageCounters.value })
    .from(usageCounters)
    .where(sql`${usageCounters.day} = 'global' AND ${usageCounters.counter} = 'last_job_run_at'`)
    .get();

  return c.json({
    day,
    emailsSentToday: emails.total,
    emailsLimit: EMAIL_LIMIT_CODES,
    codesSentToday: emails.codes,
    kvBytesUsed,
    kvBytesLimit: KV_TOTAL_LIMIT_BYTES,
    catalogueBytes: catStats.gzipBytes ?? 0,
    catalogueBytesLimit: CATALOGUE_GZIP_LIMIT_BYTES,
    failedJobsCount: failedPushJobsCount + exhaustedEmailsCount + staleInFlightEmailsCount,
    exhaustedEmailsCount,
    staleInFlightEmailsCount,
    lastJobRunAt: lastRunRow?.value ?? null,
  });
});