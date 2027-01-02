import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { canManageUnitRegistrations } from '../../../../shared/permissions';
import type { RegistrationStatus } from '../../../../shared/types';
import { jsonError, type AppEnv } from '../../../auth/middleware';
import { attendees, exceptions, submissions, type events } from '../../../db/schema';
import { writeAudit } from '../../../services/audit';
import { enqueueEmail, renderEmailHtml } from '../../../services/email';
import { createNotification, enqueueJob, wakeSender } from '../../../services/notify';
import { computeHoldExpiry, resolveOccurrenceSnapshot } from '../../../services/events';
import { hasActiveLeader, loadEventWithUnit, type AppDb } from '../shared';

export const registrationActionRoutes = new Hono<AppEnv>();

type SubmissionAction =
  | 'approve'
  | 'confirm_without_proof'
  | 'reject'
  | 'undo'
  | 'reinstate'
  | 'cancel';

type SubmissionRow = typeof submissions.$inferSelect;

const ALLOWED_TRANSITIONS: Record<SubmissionAction, ReadonlyArray<RegistrationStatus>> = {
  approve: ['proof_submitted'],
  confirm_without_proof: ['pending_payment'],
  reject: ['proof_submitted'],
  undo: ['confirmed'],
  reinstate: ['expired'], // also allows pending_payment whose hold has already elapsed
  cancel: ['pending_payment', 'proof_submitted', 'confirmed'],
};

function isHoldExpired(
  sub: Pick<SubmissionRow, 'status' | 'holdExpiresAt'>,
  now: number,
): boolean {
  return (
    sub.status === 'pending_payment' && sub.holdExpiresAt !== null && sub.holdExpiresAt <= now
  );
}

type ActionResult =
  | { ok: true; newStatus: string; notifyTitle: string; notifyBody: string }
  | {
      ok: false;
      status: 400 | 409;
      code: 'VALIDATION_ERROR' | 'CONFLICT' | 'EVENT_FULL';
      message: string;
    };

async function applySubmissionAction(
  db: AppDb,
  rawDb: D1Database,
  params: {
    sub: SubmissionRow;
    ev: typeof events.$inferSelect;
    action: SubmissionAction | undefined;
    note: string;
    attendeeId?: string;
    now: number;
  },
): Promise<ActionResult> {
  const { sub, ev, action, note, attendeeId, now } = params;
  let newHold: number | null = null;
  let resolvedOccEnd: number | null = null;
  if (
    ev.regHoldHours &&
    (action === 'reject' || action === 'undo' || action === 'reinstate')
  ) {
    const exc = await db
      .select()
      .from(exceptions)
      .where(and(eq(exceptions.eventId, ev.id), eq(exceptions.occurrenceKey, sub.occurrenceKey)))
      .get();
    const resolved = resolveOccurrenceSnapshot(ev, exc, sub.occurrenceKey);
    resolvedOccEnd = resolved.endAt;
    const computedHold = computeHoldExpiry({
      now,
      holdHours: ev.regHoldHours,
      occStart: resolved.startAt,
      occEnd: resolved.endAt,
      closesAt: ev.recurrenceJson ? resolved.startAt : ev.regClosesAt,
    });
    newHold =
      computedHold ??
      (resolved.endAt > now ? now + ev.regHoldHours * 60 * 60 * 1000 : null);
  }
  const holdExpired = isHoldExpired(sub, now);

  switch (action) {
    case 'approve': {
      if (!ALLOWED_TRANSITIONS.approve.includes(sub.status as RegistrationStatus)) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Only proof-submitted registrations can be approved.',
        };
      }
      const res = await rawDb
        .prepare(
          `UPDATE submissions
           SET status = 'confirmed',
               previous_status = ?,
               hold_expires_at = NULL,
               reason_or_note = ?,
               updated_at = ?
           WHERE id = ? AND status = 'proof_submitted'`,
        )
        .bind(sub.status, note || null, now, sub.id)
        .run();
      if (!res.meta.changes) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'This registration is no longer awaiting proof review. Reload and try again.',
        };
      }
      return {
        ok: true,
        newStatus: 'confirmed',
        notifyTitle: 'Payment confirmed',
        notifyBody: `Your ticket for ${ev.title} (${sub.paymentRef}) is now confirmed.`,
      };
    }

    case 'confirm_without_proof': {
      if (ev.status !== 'published') {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'This action is only available while the event is published.',
        };
      }
      if (!note) {
        return {
          ok: false,
          status: 400,
          code: 'VALIDATION_ERROR',
          message: 'Add a short note explaining why.',
        };
      }
      if (
        !ALLOWED_TRANSITIONS.confirm_without_proof.includes(sub.status as RegistrationStatus) ||
        holdExpired
      ) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Only active pending-payment registrations can be confirmed without proof.',
        };
      }
      const res = await rawDb
        .prepare(
          `UPDATE submissions
           SET status = 'confirmed',
               previous_status = ?,
               hold_expires_at = NULL,
               reason_or_note = ?,
               updated_at = ?
           WHERE id = ?
             AND status = 'pending_payment'
             AND (hold_expires_at IS NULL OR hold_expires_at > ?)`,
        )
        .bind(sub.status, note, now, sub.id, now)
        .run();
      if (!res.meta.changes) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message:
            'This registration is no longer pending payment or its hold has expired. Reload and try again.',
        };
      }
      return {
        ok: true,
        newStatus: 'confirmed',
        notifyTitle: 'Registration confirmed',
        notifyBody: `Your registration for ${ev.title} (${sub.paymentRef}) is now confirmed.`,
      };
    }

    case 'reject': {
      if (ev.status !== 'published') {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'This action is only available while the event is published.',
        };
      }
      if (!note) {
        return {
          ok: false,
          status: 400,
          code: 'VALIDATION_ERROR',
          message: 'Enter a reason for rejecting this proof.',
        };
      }
      if (!ALLOWED_TRANSITIONS.reject.includes(sub.status as RegistrationStatus)) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Only proof-submitted registrations can be rejected.',
        };
      }
      const res = await rawDb
        .prepare(
          `UPDATE submissions
           SET status = 'pending_payment',
               previous_status = ?,
               hold_expires_at = ?,
               hold_reminded_at = NULL,
               reason_or_note = ?,
               updated_at = ?
           WHERE id = ? AND status = 'proof_submitted'`,
        )
        .bind(sub.status, newHold, note, now, sub.id)
        .run();
      if (!res.meta.changes) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'This registration is no longer awaiting proof review. Reload and try again.',
        };
      }
      return {
        ok: true,
        newStatus: 'pending_payment',
        notifyTitle: 'Payment proof rejected',
        notifyBody: `${ev.title} (${sub.paymentRef}): ${note}. Upload new proof to keep your place.`,
      };
    }

    case 'undo': {
      if (!ALLOWED_TRANSITIONS.undo.includes(sub.status as RegistrationStatus)) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Only confirmed registrations can be undone.',
        };
      }
      if (sub.feeKobo === 0) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Free registrations cannot be undone. Cancel instead.',
        };
      }
      const prev = sub.previousStatus || 'proof_submitted';
      if (prev === sub.status) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'No earlier status to restore.',
        };
      }
      const res = await rawDb
        .prepare(
          `UPDATE submissions
           SET status = ?,
               hold_expires_at = ?,
               hold_reminded_at = NULL,
               reason_or_note = ?,
               updated_at = ?
           WHERE id = ? AND status = 'confirmed'`,
        )
        .bind(
          prev,
          prev === 'pending_payment' ? newHold : null,
          note || 'Confirmation undone by organiser',
          now,
          sub.id,
        )
        .run();
      if (!res.meta.changes) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'This registration is no longer confirmed. Reload and try again.',
        };
      }
      return {
        ok: true,
        newStatus: prev,
        notifyTitle: 'Confirmation reversed',
        notifyBody: `Your status for ${ev.title} (${sub.paymentRef}) was changed back to ${prev.replace('_', ' ')}.`,
      };
    }

    case 'reinstate': {
      if (ev.status !== 'published') {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'This action is only available while the event is published.',
        };
      }
      if (resolvedOccEnd !== null && resolvedOccEnd <= now) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Ended events cannot be reinstated.',
        };
      }
      const canReinstate =
        ALLOWED_TRANSITIONS.reinstate.includes(sub.status as RegistrationStatus) || holdExpired;
      if (!canReinstate) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Only expired registrations can be reinstated.',
        };
      }
      if (ev.regCapacity !== null) {
        const liveRow = await db
          .select({ count: sql<number>`count(*)` })
          .from(attendees)
          .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
          .where(
            and(
              eq(submissions.eventId, ev.id),
              eq(submissions.occurrenceKey, sub.occurrenceKey),
              sql`${attendees.cancelledAt} IS NULL`,
              sql`(${submissions.status} IN ('confirmed', 'proof_submitted') OR (${submissions.status} = 'pending_payment' AND (${submissions.holdExpiresAt} IS NULL OR ${submissions.holdExpiresAt} > ${now})))`,
            ),
          )
          .get();
        const subAtts = await db
          .select({ count: sql<number>`count(*)` })
          .from(attendees)
          .where(and(eq(attendees.submissionId, sub.id), sql`${attendees.cancelledAt} IS NULL`))
          .get();
        if (Number(liveRow?.count ?? 0) + Number(subAtts?.count ?? 0) > ev.regCapacity) {
          return {
            ok: false,
            status: 409,
            code: 'EVENT_FULL',
            message: 'Not enough places left to reinstate.',
          };
        }
      }
      // Re-check both expired status and capacity atomically inside UPDATE ... WHERE
      const res = await rawDb
        .prepare(
          `UPDATE submissions
           SET status = 'pending_payment',
               previous_status = 'expired',
               hold_expires_at = ?,
               hold_reminded_at = NULL,
               reason_or_note = ?,
               updated_at = ?
           WHERE id = ?
             AND (
               status = 'expired'
               OR (status = 'pending_payment' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?)
             )
             AND (
               ? IS NULL
               OR (
                 SELECT COUNT(*) FROM attendees a
                 JOIN submissions s ON s.id = a.submission_id
                 WHERE s.event_id = ?
                   AND s.occurrence_key = ?
                   AND a.cancelled_at IS NULL
                   AND (
                     s.status IN ('confirmed', 'proof_submitted')
                     OR (s.status = 'pending_payment' AND (s.hold_expires_at IS NULL OR s.hold_expires_at > ?))
                   )
               ) + (
                 SELECT COUNT(*) FROM attendees a2
                 WHERE a2.submission_id = ? AND a2.cancelled_at IS NULL
               ) <= ?
             )`,
        )
        .bind(
          newHold,
          note || 'Reinstated by organiser',
          now,
          sub.id,
          now,
          ev.regCapacity,
          ev.id,
          sub.occurrenceKey,
          now,
          sub.id,
          ev.regCapacity,
        )
        .run();
      if (!res.meta.changes) {
        return {
          ok: false,
          status: 409,
          code: ev.regCapacity !== null ? 'EVENT_FULL' : 'CONFLICT',
          message:
            ev.regCapacity !== null
              ? 'Not enough places left or status changed. Reload and try again.'
              : 'This registration is no longer expired. Reload and try again.',
        };
      }
      return {
        ok: true,
        newStatus: 'pending_payment',
        notifyTitle: 'Registration reinstated',
        notifyBody: `Your reservation for ${ev.title} (${sub.paymentRef}) has been reinstated.`,
      };
    }

    case 'cancel': {
      if (
        !ALLOWED_TRANSITIONS.cancel.includes(sub.status as RegistrationStatus) ||
        holdExpired
      ) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'This registration is already cancelled or expired.',
        };
      }

      if (attendeeId) {
        const [attRes, subRes] = await rawDb.batch<{ status: string }>([
          rawDb
            .prepare(
              `UPDATE attendees
               SET cancelled_at = ?, updated_at = ?
               WHERE id = ?
                 AND submission_id = ?
                 AND cancelled_at IS NULL
                 AND EXISTS (
                   SELECT 1 FROM submissions
                   WHERE id = ?
                     AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
                     AND NOT (status = 'pending_payment' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?)
                 )`,
            )
            .bind(now, now, attendeeId, sub.id, sub.id, now),
          rawDb
            .prepare(
              `UPDATE submissions
               SET status = CASE
                     WHEN (SELECT COUNT(*) FROM attendees a WHERE a.submission_id = submissions.id AND a.cancelled_at IS NULL) = 0
                     THEN 'cancelled'
                     ELSE status
                   END,
                   refund_to_arrange = CASE
                     WHEN status IN ('confirmed', 'proof_submitted') AND fee_kobo > 0 THEN 1
                     ELSE refund_to_arrange
                   END,
                   total_due_kobo = CASE
                     WHEN status = 'confirmed' THEN total_due_kobo
                     ELSE (SELECT COUNT(*) FROM attendees a WHERE a.submission_id = submissions.id AND a.cancelled_at IS NULL) * fee_kobo
                   END,
                   reason_or_note = CASE
                     WHEN (SELECT COUNT(*) FROM attendees a WHERE a.submission_id = submissions.id AND a.cancelled_at IS NULL) = 0
                     THEN ?
                     ELSE reason_or_note
                   END,
                   updated_at = ?
               WHERE id = ?
                 AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
                 AND NOT (status = 'pending_payment' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?)
                 AND EXISTS (
                   SELECT 1 FROM attendees
                   WHERE id = ? AND submission_id = ? AND cancelled_at = ? AND updated_at = ?
                 )
               RETURNING status`,
            )
            .bind(
              note || 'Cancelled by organiser',
              now,
              sub.id,
              now,
              attendeeId,
              sub.id,
              now,
              now,
            ),
        ]);
        if (!attRes?.meta?.changes || !subRes?.meta?.changes) {
          return {
            ok: false,
            status: 409,
            code: 'CONFLICT',
            message: 'This attendee or registration is already cancelled or expired. Reload and try again.',
          };
        }
        const newStatus = subRes.results?.[0]?.status ?? sub.status;
        return {
          ok: true,
          newStatus,
          notifyTitle: 'Attendee cancelled',
          notifyBody: `One attendee in ${sub.paymentRef} for ${ev.title} was cancelled by the organiser.`,
        };
      }

      const [subRes] = await rawDb.batch([
        rawDb
          .prepare(
            `UPDATE submissions
             SET status = 'cancelled',
                 refund_to_arrange = CASE
                   WHEN status IN ('confirmed', 'proof_submitted') AND fee_kobo > 0 THEN 1
                   ELSE refund_to_arrange
                 END,
                 reason_or_note = ?,
                 updated_at = ?
             WHERE id = ?
               AND status IN ('pending_payment', 'proof_submitted', 'confirmed')
               AND NOT (status = 'pending_payment' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?)`,
          )
          .bind(note || 'Cancelled by organiser', now, sub.id, now),
        rawDb
          .prepare(
            `UPDATE attendees
             SET cancelled_at = ?, updated_at = ?
             WHERE submission_id = ?
               AND cancelled_at IS NULL
               AND EXISTS (
                 SELECT 1 FROM submissions
                 WHERE id = ? AND status = 'cancelled' AND updated_at = ?
               )`,
          )
          .bind(now, now, sub.id, sub.id, now),
      ]);
      if (!subRes?.meta?.changes) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'This registration is already cancelled or expired. Reload and try again.',
        };
      }
      return {
        ok: true,
        newStatus: 'cancelled',
        notifyTitle: 'Registration cancelled',
        notifyBody: `Your registration for ${ev.title} (${sub.paymentRef}) was cancelled by the organiser.`,
      };
    }

    default:
      return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'Invalid action.' };
  }
}

// Organiser payment & status actions: approve | confirm_without_proof | reject | undo | reinstate | cancel
registrationActionRoutes.post('/submissions/:subId/action', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const sub = await db
    .select()
    .from(submissions)
    .where(eq(submissions.id, c.req.param('subId')))
    .get();
  if (!sub) return jsonError(c, 404, 'NOT_FOUND', 'Registration not found.');

  const loaded = await loadEventWithUnit(db, sub.eventId);
  if (!loaded) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  const { ev, unit } = loaded;

  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot modify this registration.');
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    action?: SubmissionAction;
    note?: string;
    attendeeId?: string;
  };
  const note = (body.note ?? '').trim().slice(0, 300);
  const now = Date.now();

  const result = await applySubmissionAction(db, c.env.DB, {
    sub,
    ev,
    action: body.action,
    note,
    attendeeId: body.attendeeId,
    now,
  });
  if (!result.ok) {
    return jsonError(c, result.status, result.code, result.message);
  }

  const { newStatus, notifyTitle, notifyBody } = result;
  const action = body.action!;

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: `payment_${action}`,
    targetType: 'submission',
    targetId: sub.id,
    details: `${sub.paymentRef} -> ${newStatus}${note ? ` (${note})` : ''}`,
  });

  if (sub.userId) {
    await createNotification(db, {
      audienceType: 'person',
      audienceId: sub.userId,
      type: `reg_${action}`,
      title: notifyTitle,
      body: notifyBody,
      link: '/tickets',
    });
    await enqueueJob(db, {
      dedupeKey: `reg_act_push:${sub.id}:${action}:${now}`,
      type: 'payment_update',
      payload: {
        userId: sub.userId,
        title: notifyTitle,
        body: notifyBody,
        link: '/tickets',
      },
    });
  }
  if (sub.email) {
    await enqueueEmail(db, {
      dedupeKey: `reg_act:${sub.id}:${action}:${now}`,
      priority: 'transactional',
      toEmail: sub.email,
      subject: `${notifyTitle}: ${ev.title}`,
      htmlBody: renderEmailHtml({ title: notifyTitle, bodyParagraphs: [notifyBody] }),
      textBody: notifyBody,
    });
  }
  c.executionCtx.waitUntil(wakeSender(c.env.SENDER));

  return c.json({ ok: true, status: newStatus });
});