import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { proofSubmitMetaSchema } from '../../../shared/schemas';
import { jsonError, type AppEnv } from '../../auth/middleware';
import { attendees, events, exceptions, submissions } from '../../db/schema';
import { resolveOccurrenceSnapshot } from '../../services/events';
import { storeReceipt } from '../../services/files';
import { createNotification, enqueueJob, wakeSender } from '../../services/notify';
import { verifyToken } from '../../services/tokens';

export const ticketActionRoutes = new Hono<AppEnv>();

// Upload payment proof (proof or manage token only; view QR token rejected)
ticketActionRoutes.post('/tickets/:token/proof', async (c) => {
  const token = c.req.param('token');
  const verified = await verifyToken(token, c.env.TOKEN_SECRET, ['proof', 'manage']);
  if (!verified) {
    return jsonError(c, 403, 'FORBIDDEN', 'This link cannot upload payment proof.');
  }

  const db = c.get('db');
  const sub = await db.select().from(submissions).where(eq(submissions.id, verified.sid)).get();
  if (!sub) return jsonError(c, 404, 'NOT_FOUND', 'Registration not found.');

  const ev = await db.select().from(events).where(eq(events.id, sub.eventId)).get();
  if (!ev) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  if (ev.status === 'hidden') {
    return jsonError(c, 409, 'CONFLICT', 'Proof upload is paused while this event is hidden.');
  }

  const now = Date.now();
  if (sub.status === 'pending_payment' && sub.holdExpiresAt && sub.holdExpiresAt <= now) {
    await db
      .update(submissions)
      .set({ status: 'expired', updatedAt: now })
      .where(eq(submissions.id, sub.id));
    return jsonError(
      c,
      409,
      'CONFLICT',
      'This payment hold has expired. Contact the organiser or register again.',
    );
  }
  if (sub.status !== 'pending_payment' && sub.status !== 'proof_submitted') {
    return jsonError(c, 409, 'CONFLICT', 'Payment proof cannot be uploaded for this status.');
  }

  const formData = await c.req.formData();
  const senderNameRaw = String(formData.get('senderName') ?? '');
  const txRefRaw = String(formData.get('txRef') ?? '');
  const fileEntry = formData.get('receipt');

  const meta = v.safeParse(proofSubmitMetaSchema, { senderName: senderNameRaw, txRef: txRefRaw });
  if (!meta.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', meta.issues[0]?.message || 'Enter sender name.');
  }

  const hasFile = fileEntry instanceof File && fileEntry.size > 0;
  if (!hasFile && !meta.output.txRef && !sub.receiptKey) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      'Upload a receipt (image or PDF) or enter the bank transaction reference.',
    );
  }

  let receiptKey = sub.receiptKey;
  let receiptContentType = sub.receiptContentType;
  let warning: string | null = null;

  if (hasFile) {
    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    const stored = await storeReceipt(c.env.FILES, db, bytes, ev.endAt);
    if (!stored.ok) {
      if (stored.code === 'STORAGE_FULL' && meta.output.txRef) {
        warning = 'File storage is full, so only your transaction reference was saved.';
      } else {
        return jsonError(
          c,
          stored.code === 'STORAGE_FULL' ? 503 : 400,
          stored.code === 'STORAGE_FULL' ? 'STORAGE_FULL' : 'VALIDATION_ERROR',
          stored.message,
        );
      }
    } else {
      receiptKey = stored.key;
      receiptContentType = stored.contentType;
    }
  }

  await db
    .update(submissions)
    .set({
      status: 'proof_submitted',
      senderName: meta.output.senderName,
      txRef: meta.output.txRef || null,
      receiptKey,
      receiptContentType,
      updatedAt: now,
    })
    .where(eq(submissions.id, sub.id));

  await createNotification(db, {
    audienceType: 'unit_leaders',
    audienceId: ev.unitId,
    type: 'proof_submitted',
    title: 'Payment proof submitted',
    body: `${meta.output.senderName} uploaded proof for ${ev.title} (${sub.paymentRef}).`,
    link: `/manage/events/${ev.id}/registrations`,
  });

  await enqueueJob(db, {
    dedupeKey: `proof:${sub.id}:${now}`,
    type: 'proof_submitted',
    payload: {
      unitId: ev.unitId,
      eventId: ev.id,
      title: 'Payment proof submitted',
      body: `${ev.title} · ${sub.paymentRef}`,
      link: `/manage/events/${ev.id}/registrations`,
    },
  });
  c.executionCtx.waitUntil(wakeSender(c.env.SENDER));

  return c.json({ ok: true, status: 'proof_submitted', ...(warning ? { warning } : {}) });
});

// Download own uploaded receipt (submitter with proof or manage token only; view QR token rejected)
ticketActionRoutes.get('/tickets/:token/receipt', async (c) => {
  const token = c.req.param('token');
  const verified = await verifyToken(token, c.env.TOKEN_SECRET, ['proof', 'manage']);
  if (!verified) {
    return jsonError(c, 403, 'FORBIDDEN', 'This link cannot open payment receipts.');
  }

  const db = c.get('db');
  const sub = await db.select().from(submissions).where(eq(submissions.id, verified.sid)).get();
  if (!sub || !sub.receiptKey) {
    return jsonError(c, 404, 'NOT_FOUND', 'Receipt not found.');
  }

  const obj = await c.env.FILES.get(sub.receiptKey, { type: 'arrayBuffer' });
  if (!obj) {
    return jsonError(c, 404, 'NOT_FOUND', 'Receipt file is no longer available.');
  }

  const ext = sub.receiptContentType === 'application/pdf' ? 'pdf' : 'jpg';
  return new Response(obj, {
    status: 200,
    headers: {
      'Content-Type': sub.receiptContentType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="receipt-${sub.paymentRef}.${ext}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
});

// Cancel registration (manage token only, before event starts)
ticketActionRoutes.post('/tickets/:token/cancel', async (c) => {
  const token = c.req.param('token');
  const verified = await verifyToken(token, c.env.TOKEN_SECRET, ['manage']);
  if (!verified) {
    return jsonError(c, 403, 'FORBIDDEN', 'This link cannot cancel registrations.');
  }

  const db = c.get('db');
  const body = (await c.req.json().catch(() => ({}))) as { attendeeId?: string };
  const sub = await db.select().from(submissions).where(eq(submissions.id, verified.sid)).get();
  if (!sub) return jsonError(c, 404, 'NOT_FOUND', 'Registration not found.');

  const ev = await db.select().from(events).where(eq(events.id, sub.eventId)).get();
  if (!ev) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  const exc = await db
    .select()
    .from(exceptions)
    .where(and(eq(exceptions.eventId, ev.id), eq(exceptions.occurrenceKey, sub.occurrenceKey)))
    .get();
  const resolved = resolveOccurrenceSnapshot(ev, exc, sub.occurrenceKey);

  const now = Date.now();
  if (now >= resolved.startAt) {
    return jsonError(c, 409, 'CONFLICT', 'You cannot cancel after the event has started.');
  }
  if (sub.status === 'cancelled' || sub.status === 'expired') {
    return jsonError(c, 409, 'CONFLICT', 'This registration is already closed.');
  }

  const wasPaidConfirmed = sub.status === 'confirmed' && sub.feeKobo > 0;

  if (body.attendeeId) {
    await db
      .update(attendees)
      .set({ cancelledAt: now, updatedAt: now })
      .where(and(eq(attendees.id, body.attendeeId), eq(attendees.submissionId, sub.id)));

    const activeLeft = await db
      .select({ count: sql<number>`count(*)` })
      .from(attendees)
      .where(and(eq(attendees.submissionId, sub.id), sql`${attendees.cancelledAt} IS NULL`))
      .get();
    const remaining = Number(activeLeft?.count ?? 0);

    if (remaining === 0) {
      await db
        .update(submissions)
        .set({
          status: 'cancelled',
          refundToArrange: wasPaidConfirmed,
          totalDueKobo: sub.status === 'confirmed' ? sub.totalDueKobo : 0,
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
  } else {
    await db
      .update(submissions)
      .set({ status: 'cancelled', refundToArrange: wasPaidConfirmed, updatedAt: now })
      .where(eq(submissions.id, sub.id));
    await db
      .update(attendees)
      .set({ cancelledAt: now, updatedAt: now })
      .where(and(eq(attendees.submissionId, sub.id), sql`${attendees.cancelledAt} IS NULL`));
  }

  return c.json({ ok: true });
});

// Claim a guest registration into the signed-in member's account
ticketActionRoutes.post('/tickets/:token/claim', async (c) => {
  const user = c.get('user');
  if (!user) {
    return jsonError(c, 401, 'UNAUTHORIZED', 'Sign in first to add this ticket to your account.');
  }

  const verified = await verifyToken(c.req.param('token'), c.env.TOKEN_SECRET, ['manage']);
  if (!verified) return jsonError(c, 403, 'FORBIDDEN', 'Invalid private link.');

  const db = c.get('db');
  await db
    .update(submissions)
    .set({ userId: user.id, updatedAt: Date.now() })
    .where(eq(submissions.id, verified.sid));

  return c.json({ ok: true });
});