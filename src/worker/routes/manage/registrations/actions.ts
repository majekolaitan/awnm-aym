import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { DEFAULT_HOLD_HOURS } from '../../../../shared/constants';
import { canManageUnitRegistrations } from '../../../../shared/permissions';
import { jsonError, type AppEnv } from '../../../auth/middleware';
import { attendees, submissions, type events } from '../../../db/schema';
import { writeAudit } from '../../../services/audit';
import { enqueueEmail, renderEmailHtml } from '../../../services/email';
import { createNotification, enqueueJob, wakeSender } from '../../../services/notify';
import { hasActiveLeader, loadEventWithUnit, type AppDb } from '../shared';

export const registrationActionRoutes = new Hono<AppEnv>();

type SubmissionAction =
  | 'approve'
  | 'confirm_without_proof'
  | 'reject'
  | 'undo'
  | 'reinstate'
  | 'cancel';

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
  params: {
    sub: typeof submissions.$inferSelect;
    ev: typeof events.$inferSelect;
    action: SubmissionAction | undefined;
    note: string;
    attendeeId?: string;
    now: number;
  },
): Promise<ActionResult> {
  const { sub, ev, action, note, attendeeId, now } = params;
  const holdMs = (ev.regHoldHours ?? DEFAULT_HOLD_HOURS) * 60 * 60 * 1000;
  const newHold = Math.min(ev.startAt, now + holdMs);

  switch (action) {
    case 'approve': {
      if (sub.status !== 'proof_submitted') {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Only proof-submitted registrations can be approved.',
        };
      }
      await db
        .update(submissions)
        .set({
          status: 'confirmed',
          previousStatus: sub.status,
          holdExpiresAt: null,
          reasonOrNote: note || null,
          updatedAt: now,
        })
        .where(eq(submissions.id, sub.id));
      return {
        ok: true,
        newStatus: 'confirmed',
        notifyTitle: 'Payment confirmed',
        notifyBody: `Your ticket for ${ev.title} (${sub.paymentRef}) is now confirmed.`,
      };
    }

    case 'confirm_without_proof': {
      if (!note) {
        return {
          ok: false,
          status: 400,
          code: 'VALIDATION_ERROR',
          message: 'Add a short note explaining why.',
        };
      }
      await db
        .update(submissions)
        .set({
          status: 'confirmed',
          previousStatus: sub.status,
          holdExpiresAt: null,
          reasonOrNote: note,
          updatedAt: now,
        })
        .where(eq(submissions.id, sub.id));
      return {
        ok: true,
        newStatus: 'confirmed',
        notifyTitle: 'Registration confirmed',
        notifyBody: `Your registration for ${ev.title} (${sub.paymentRef}) is now confirmed.`,
      };
    }

    case 'reject': {
      if (!note) {
        return {
          ok: false,
          status: 400,
          code: 'VALIDATION_ERROR',
          message: 'Enter a reason for rejecting this proof.',
        };
      }
      await db
        .update(submissions)
        .set({
          status: 'pending_payment',
          previousStatus: sub.status,
          holdExpiresAt: ev.regHoldHours ? newHold : null,
          reasonOrNote: note,
          updatedAt: now,
        })
        .where(eq(submissions.id, sub.id));
      return {
        ok: true,
        newStatus: 'pending_payment',
        notifyTitle: 'Payment proof rejected',
        notifyBody: `${ev.title} (${sub.paymentRef}): ${note}. Upload new proof to keep your place.`,
      };
    }

    case 'undo': {
      if (sub.status !== 'confirmed') {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICT',
          message: 'Only confirmed registrations can be undone.',
        };
      }
      const prev = sub.previousStatus || (sub.feeKobo > 0 ? 'proof_submitted' : 'confirmed');
      await db
        .update(submissions)
        .set({
          status: prev,
          holdExpiresAt: prev === 'pending_payment' && ev.regHoldHours ? newHold : null,
          reasonOrNote: note || 'Confirmation undone by organiser',
          updatedAt: now,
        })
        .where(eq(submissions.id, sub.id));
      return {
        ok: true,
        newStatus: prev,
        notifyTitle: 'Confirmation reversed',
        notifyBody: `Your status for ${ev.title} (${sub.paymentRef}) was changed back to ${prev.replace('_', ' ')}.`,
      };
    }

    case 'reinstate': {
      if (sub.status !== 'expired') {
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
      await db
        .update(submissions)
        .set({
          status: 'pending_payment',
          holdExpiresAt: ev.regHoldHours ? newHold : null,
          reasonOrNote: note || 'Reinstated by organiser',
          updatedAt: now,
        })
        .where(eq(submissions.id, sub.id));
      return {
        ok: true,
        newStatus: 'pending_payment',
        notifyTitle: 'Registration reinstated',
        notifyBody: `Your reservation for ${ev.title} (${sub.paymentRef}) has been reinstated.`,
      };
    }

    case 'cancel': {
      const wasPaidConfirmed = sub.status === 'confirmed' && sub.feeKobo > 0;
      if (attendeeId) {
        let newStatus = sub.status;
        await db
          .update(attendees)
          .set({ cancelledAt: now, updatedAt: now })
          .where(and(eq(attendees.id, attendeeId), eq(attendees.submissionId, sub.id)));
        const activeLeft = await db
          .select({ count: sql<number>`count(*)` })
          .from(attendees)
          .where(and(eq(attendees.submissionId, sub.id), sql`${attendees.cancelledAt} IS NULL`))
          .get();
        const remaining = Number(activeLeft?.count ?? 0);
        if (remaining === 0) {
          newStatus = 'cancelled';
          await db
            .update(submissions)
            .set({
              status: 'cancelled',
              refundToArrange: wasPaidConfirmed,
              totalDueKobo: sub.status === 'confirmed' ? sub.totalDueKobo : 0,
              reasonOrNote: note || 'Cancelled by organiser',
              updatedAt: now,
            })
            .where(eq(submissions.id, sub.id));
        } else if (sub.status !== 'confirmed') {
          await db
            .update(submissions)
            .set({ totalDueKobo: remaining * sub.feeKobo, updatedAt: now })
            .where(eq(submissions.id, sub.id));
        } else if (wasPaidConfirmed) {
          await db
            .update(submissions)
            .set({ refundToArrange: true, updatedAt: now })
            .where(eq(submissions.id, sub.id));
        }
        return {
          ok: true,
          newStatus,
          notifyTitle: 'Attendee cancelled',
          notifyBody: `One attendee in ${sub.paymentRef} for ${ev.title} was cancelled by the organiser.`,
        };
      }

      await db
        .update(submissions)
        .set({
          status: 'cancelled',
          refundToArrange: wasPaidConfirmed,
          reasonOrNote: note || 'Cancelled by organiser',
          updatedAt: now,
        })
        .where(eq(submissions.id, sub.id));
      await db
        .update(attendees)
        .set({ cancelledAt: now, updatedAt: now })
        .where(and(eq(attendees.submissionId, sub.id), sql`${attendees.cancelledAt} IS NULL`));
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

  const result = await applySubmissionAction(db, {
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