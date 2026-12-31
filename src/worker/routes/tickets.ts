import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { normalizeNigerianPhone } from '../../shared/format';
import { findTicketSchema, proofSubmitMetaSchema } from '../../shared/schemas';
import { checkRateLimit, jsonError, type AppEnv } from '../auth/middleware';
import { attendees, events, eventFamilies, exceptions, submissions, units } from '../db/schema';
import { resolveOccurrenceSnapshot } from '../services/events';
import { storeReceipt } from '../services/files';
import { createNotification, enqueueJob, wakeSender } from '../services/notify';
import { signToken, tokenExpirySeconds, verifyToken } from '../services/tokens';
import { verifyTurnstile } from '../services/turnstile';

export const ticketRoutes = new Hono<AppEnv>();

async function loadTicketPayload(
  db: AppEnv['Variables']['db'],
  secret: string,
  submissionId: string,
  singleAttendeeId?: string,
  includeManageFields = false,
) {
  const sub = await db.select().from(submissions).where(eq(submissions.id, submissionId)).get();
  if (!sub) return null;

  const ev = await db.select().from(events).where(eq(events.id, sub.eventId)).get();
  if (!ev) return null;

  const fam = await db.select().from(eventFamilies).where(eq(eventFamilies.id, ev.familyId)).get();
  const unit = await db.select().from(units).where(eq(units.id, ev.unitId)).get();
  const exc = await db
    .select()
    .from(exceptions)
    .where(and(eq(exceptions.eventId, ev.id), eq(exceptions.occurrenceKey, sub.occurrenceKey)))
    .get();
  const resolved = resolveOccurrenceSnapshot(ev, exc, sub.occurrenceKey);
  const attRows = await db.select().from(attendees).where(eq(attendees.submissionId, sub.id));

  const filtered = singleAttendeeId
    ? attRows.filter((a) => a.id === singleAttendeeId)
    : attRows;
  if (filtered.length === 0) return null;

  const now = Date.now();
  const effectiveStatus =
    sub.status === 'pending_payment' && sub.holdExpiresAt && sub.holdExpiresAt <= now
      ? 'expired'
      : sub.status;

  const exp = tokenExpirySeconds(resolved.endAt);
  const items = await Promise.all(
    filtered.map(async (a) => ({
      id: a.id,
      number: a.number,
      name: a.name,
      gender: a.gender,
      ageGroup: a.ageGroup,
      under18: a.under18,
      phone: includeManageFields ? a.phone : null,
      cancelledAt: a.cancelledAt,
      viewToken: await signToken({ p: 'view', sid: sub.id, aid: a.id, exp }, secret),
    })),
  );

  return {
    submissionId: sub.id,
    eventId: ev.id,
    code: fam?.code ?? '',
    slug: fam?.slug ?? '',
    eventTitle: resolved.title,
    eventStatus: resolved.cancelled && ev.status === 'published' ? 'cancelled' : ev.status,
    occurrenceKey: sub.occurrenceKey,
    startAt: resolved.startAt,
    endAt: resolved.endAt,
    allDay: resolved.allDay,
    venue: resolved.venue,
    town: resolved.town,
    unitName: unit?.name ?? '',
    contactName: ev.contactName,
    contactPhone: ev.contactPhone,
    paymentRef: sub.paymentRef,
    isGroup: sub.isGroup,
    status: effectiveStatus,
    feeKobo: sub.feeKobo,
    totalDueKobo: sub.totalDueKobo,
    holdExpiresAt: sub.holdExpiresAt,
    senderName: includeManageFields ? sub.senderName : null,
    txRef: includeManageFields ? sub.txRef : null,
    hasReceipt: Boolean(sub.receiptKey),
    rejectReason: sub.status === 'pending_payment' ? sub.reasonOrNote : null,
    bank:
      includeManageFields &&
      ev.bankName &&
      ev.bankAccountName &&
      ev.bankAccountNumber
        ? {
            bankName: ev.bankName,
            accountName: ev.bankAccountName,
            accountNumber: ev.bankAccountNumber,
          }
        : null,
    attendees: items,
    checkedAt: now,
  };
}

// Find my ticket (number + phone/email, Turnstile, rate limited, returns proof token — no cancel)
ticketRoutes.post('/tickets/find', async (c) => {
  const db = c.get('db');
  const ip = c.get('clientIp');

  const rl = await checkRateLimit(db, `find_ticket:${ip}`, 10, 10 * 60 * 1000);
  if (!rl.allowed) {
    return jsonError(c, 429, 'RATE_LIMITED', 'Too many searches. Try again in a few minutes.');
  }

  let bodyRaw: unknown;
  try {
    bodyRaw = await c.req.json();
  } catch {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid JSON body.');
  }

  const parsed = v.safeParse(findTicketSchema, bodyRaw);
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check your details.');
  }

  const isLocalDev = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(c.get('origin'));

  const okBot = isLocalDev
    ? true
    : await verifyTurnstile(c.env.TURNSTILE_SECRET, parsed.output.turnstileToken, ip);

  if (!okBot) {
    return jsonError(c, 400, 'BOT_CHECK_FAILED', 'Please complete the verification check.');
  }

  const num = parsed.output.number.toUpperCase();
  const contactRaw = parsed.output.contact.trim();
  const contactEmail = contactRaw.includes('@') ? contactRaw.toLowerCase() : null;
  const contactPhone = contactEmail ? null : normalizeNigerianPhone(contactRaw);

  if (!contactEmail && !contactPhone) {
    return jsonError(c, 404, 'NOT_FOUND', 'No matching ticket found.');
  }

  let subId: string | null = null;
  if (num.startsWith('GRP')) {
    const sub = await db.select().from(submissions).where(eq(submissions.paymentRef, num)).get();
    if (
      sub &&
      ((contactEmail && sub.email === contactEmail) || (contactPhone && sub.phone === contactPhone))
    ) {
      subId = sub.id;
    }
  } else {
    const att = await db.select().from(attendees).where(eq(attendees.number, num)).get();
    if (att) {
      const sub = await db.select().from(submissions).where(eq(submissions.id, att.submissionId)).get();
      if (
        sub &&
        ((contactEmail && sub.email === contactEmail) ||
          (contactPhone &&
            (sub.phone === contactPhone ||
              att.phone === contactPhone ||
              att.guardianPhone === contactPhone)))
      ) {
        subId = sub.id;
      }
    }
  }

  if (!subId) {
    return jsonError(c, 404, 'NOT_FOUND', 'No ticket matched that number and contact.');
  }

  const payload = await loadTicketPayload(db, c.env.TOKEN_SECRET, subId, undefined, true);
  if (!payload) return jsonError(c, 404, 'NOT_FOUND', 'No matching ticket found.');

  const exp = tokenExpirySeconds(payload.endAt);
  const proofToken = await signToken({ p: 'proof', sid: subId, exp }, c.env.TOKEN_SECRET);

  return c.json({
    ...payload,
    proofToken,
  });
});

// Get live ticket status by signed token (view, proof or manage)
ticketRoutes.get('/tickets/:token', async (c) => {
  const token = c.req.param('token');
  const verified = await verifyToken(token, c.env.TOKEN_SECRET, ['view', 'proof', 'manage']);
  if (!verified) {
    return jsonError(c, 404, 'NOT_FOUND', 'This ticket link is invalid or has expired.');
  }

  const db = c.get('db');
  const includeManage = verified.p === 'proof' || verified.p === 'manage';
  const payload = await loadTicketPayload(
    db,
    c.env.TOKEN_SECRET,
    verified.sid,
    verified.p === 'view' ? verified.aid : undefined,
    includeManage,
  );
  if (!payload) {
    return jsonError(c, 404, 'NOT_FOUND', 'Ticket not found.');
  }

  return c.json({
    purpose: verified.p,
    ...payload,
  });
});

// Upload payment proof (proof or manage token only; view QR token rejected)
ticketRoutes.post('/tickets/:token/proof', async (c) => {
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
ticketRoutes.get('/tickets/:token/receipt', async (c) => {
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
ticketRoutes.post('/tickets/:token/cancel', async (c) => {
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
ticketRoutes.post('/tickets/:token/claim', async (c) => {
  const user = c.get('user');
  if (!user) return jsonError(c, 401, 'UNAUTHORIZED', 'Sign in first to add this ticket to your account.');

  const verified = await verifyToken(c.req.param('token'), c.env.TOKEN_SECRET, ['manage']);
  if (!verified) return jsonError(c, 403, 'FORBIDDEN', 'Invalid private link.');

  const db = c.get('db');
  await db
    .update(submissions)
    .set({ userId: user.id, updatedAt: Date.now() })
    .where(eq(submissions.id, verified.sid));

  return c.json({ ok: true });
});
