import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { normalizeNigerianPhone } from '../../../shared/format';
import { findTicketSchema } from '../../../shared/schemas';
import { checkRateLimit, jsonError, type AppEnv } from '../../auth/middleware';
import { attendees, events, eventFamilies, exceptions, submissions, units } from '../../db/schema';
import { resolveOccurrenceSnapshot } from '../../services/events';
import { signToken, tokenExpirySeconds, verifyToken } from '../../services/tokens';
import { verifyTurnstile } from '../../services/turnstile';

type AppDb = AppEnv['Variables']['db'];

export const ticketLookupRoutes = new Hono<AppEnv>();

async function loadTicketPayload(
  db: AppDb,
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

  const filtered = singleAttendeeId ? attRows.filter((a) => a.id === singleAttendeeId) : attRows;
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
      includeManageFields && ev.bankName && ev.bankAccountName && ev.bankAccountNumber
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

async function findSubmissionByNumberAndContact(
  db: AppDb,
  number: string,
  contactEmail: string | null,
  contactPhone: string | null,
): Promise<string | null> {
  if (number.startsWith('GRP')) {
    const sub = await db.select().from(submissions).where(eq(submissions.paymentRef, number)).get();
    if (
      sub &&
      ((contactEmail && sub.email === contactEmail) || (contactPhone && sub.phone === contactPhone))
    ) {
      return sub.id;
    }
    return null;
  }

  const att = await db.select().from(attendees).where(eq(attendees.number, number)).get();
  if (!att) return null;

  const sub = await db.select().from(submissions).where(eq(submissions.id, att.submissionId)).get();
  if (
    sub &&
    ((contactEmail && sub.email === contactEmail) ||
      (contactPhone &&
        (sub.phone === contactPhone ||
          att.phone === contactPhone ||
          att.guardianPhone === contactPhone)))
  ) {
    return sub.id;
  }
  return null;
}

// Find my ticket (number + phone/email, Turnstile, rate limited, returns proof token — no cancel)
ticketLookupRoutes.post('/tickets/find', async (c) => {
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

  const subId = await findSubmissionByNumberAndContact(db, num, contactEmail, contactPhone);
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
ticketLookupRoutes.get('/tickets/:token', async (c) => {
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