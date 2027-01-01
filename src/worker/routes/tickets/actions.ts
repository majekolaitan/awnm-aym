import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { MAX_RECEIPT_PDF_BYTES } from '../../../shared/constants';
import { proofSubmitMetaSchema } from '../../../shared/schemas';
import { checkRateLimit, jsonError, type AppEnv } from '../../auth/middleware';
import { attendees, events, exceptions, submissions } from '../../db/schema';
import { resolveOccurrenceSnapshot } from '../../services/events';
import { deleteStoredFile, storeReceipt } from '../../services/files';
import { createNotification, enqueueJob, wakeSender } from '../../services/notify';
import { verifyToken } from '../../services/tokens';

export const ticketActionRoutes = new Hono<AppEnv>();

const MAX_PROOF_BODY_BYTES = MAX_RECEIPT_PDF_BYTES + 64 * 1024;
const PROOF_RATE_LIMIT = 5;
const PROOF_RATE_WINDOW_MS = 60 * 60 * 1000;

async function parseBoundedFormData(
  req: Request,
  maxBytes: number,
): Promise<
  | { ok: true; formData: FormData }
  | { ok: false; status: 400 | 413; message: string }
> {
  const lenHeader = req.headers.get('Content-Length');
  if (lenHeader !== null) {
    const len = Number(lenHeader);
    if (!Number.isFinite(len) || len < 0) {
      return { ok: false, status: 400, message: 'Invalid upload size.' };
    }
    if (len > maxBytes) {
      return {
        ok: false,
        status: 413,
        message: 'Upload is too large. Receipts must be 500 KB or smaller.',
      };
    }
  }

  const contentType = req.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    return { ok: false, status: 400, message: 'Expected a multipart form upload.' };
  }

  const body = req.body;
  if (!body) {
    return { ok: false, status: 400, message: 'Missing form data.' };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return {
        ok: false,
        status: 413,
        message: 'Upload is too large. Receipts must be 500 KB or smaller.',
      };
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const formData = await new Request(req.url, {
      method: req.method,
      headers: { 'Content-Type': contentType },
      body: merged,
    }).formData();
    return { ok: true, formData };
  } catch {
    return { ok: false, status: 400, message: 'Invalid form upload.' };
  }
}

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

  const rl = await checkRateLimit(
    db,
    `proof_upload:${sub.id}`,
    PROOF_RATE_LIMIT,
    PROOF_RATE_WINDOW_MS,
  );
  if (!rl.allowed) {
    return jsonError(
      c,
      429,
      'RATE_LIMITED',
      'Too many proof uploads for this registration. Try again later.',
    );
  }

  const parsedForm = await parseBoundedFormData(c.req.raw, MAX_PROOF_BODY_BYTES);
  if (!parsedForm.ok) {
    return jsonError(c, parsedForm.status, 'VALIDATION_ERROR', parsedForm.message);
  }
  const formData = parsedForm.formData;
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

  if (hasFile && fileEntry.size > MAX_RECEIPT_PDF_BYTES) {
    return jsonError(c, 413, 'VALIDATION_ERROR', 'Receipt file must be 500 KB or smaller.');
  }

  const previousReceiptKey = sub.receiptKey;
  let newlyUploadedKey: string | null = null;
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
      newlyUploadedKey = stored.key;
      receiptKey = stored.key;
      receiptContentType = stored.contentType;
    }
  }

  const updateRes = await c.env.DB.prepare(
    `UPDATE submissions
     SET status = 'proof_submitted',
         sender_name = ?,
         tx_ref = ?,
         receipt_key = ?,
         receipt_content_type = ?,
         updated_at = ?
     WHERE id = ?
       AND (
         status = 'proof_submitted'
         OR (status = 'pending_payment' AND (hold_expires_at IS NULL OR hold_expires_at > ?))
       )
       AND receipt_key IS ?`,
  )
    .bind(
      meta.output.senderName,
      meta.output.txRef || null,
      receiptKey,
      receiptContentType,
      now,
      sub.id,
      now,
      previousReceiptKey,
    )
    .run();

  if (!updateRes.meta.changes) {
    if (newlyUploadedKey) {
      await deleteStoredFile(c.env.FILES, db, newlyUploadedKey);
    }
    return jsonError(
      c,
      409,
      'CONFLICT',
      'This registration was updated by someone else. Reload and try again.',
    );
  }

  if (newlyUploadedKey && previousReceiptKey && previousReceiptKey !== newlyUploadedKey) {
    await deleteStoredFile(c.env.FILES, db, previousReceiptKey);
  }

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

  const refundFlagExpr = sql<boolean>`CASE
    WHEN ${submissions.refundToArrange} = 1 OR (${submissions.status} IN ('confirmed', 'proof_submitted') AND ${submissions.feeKobo} > 0)
    THEN 1
    ELSE 0
  END`;
  const liveStatuses = ['pending_payment', 'proof_submitted', 'confirmed'];

  if (body.attendeeId) {
    await db
      .update(attendees)
      .set({ cancelledAt: now, updatedAt: now })
      .where(
        and(
          eq(attendees.id, body.attendeeId),
          eq(attendees.submissionId, sub.id),
          isNull(attendees.cancelledAt),
        ),
      );

    const activeLeft = await db
      .select({ count: sql<number>`count(*)` })
      .from(attendees)
      .where(and(eq(attendees.submissionId, sub.id), isNull(attendees.cancelledAt)))
      .get();
    const remaining = Number(activeLeft?.count ?? 0);

    if (remaining === 0) {
      await db
        .update(submissions)
        .set({
          status: 'cancelled',
          refundToArrange: refundFlagExpr,
          totalDueKobo: sub.status === 'confirmed' ? sub.totalDueKobo : 0,
          updatedAt: now,
        })
        .where(and(eq(submissions.id, sub.id), inArray(submissions.status, liveStatuses)));
    } else if (sub.status !== 'confirmed') {
      await db
        .update(submissions)
        .set({
          totalDueKobo: remaining * sub.feeKobo,
          refundToArrange: refundFlagExpr,
          updatedAt: now,
        })
        .where(and(eq(submissions.id, sub.id), inArray(submissions.status, liveStatuses)));
    } else {
      await db
        .update(submissions)
        .set({ refundToArrange: refundFlagExpr, updatedAt: now })
        .where(and(eq(submissions.id, sub.id), inArray(submissions.status, liveStatuses)));
    }
  } else {
    await db
      .update(submissions)
      .set({ status: 'cancelled', refundToArrange: refundFlagExpr, updatedAt: now })
      .where(and(eq(submissions.id, sub.id), inArray(submissions.status, liveStatuses)));
    await db
      .update(attendees)
      .set({ cancelledAt: now, updatedAt: now })
      .where(and(eq(attendees.submissionId, sub.id), isNull(attendees.cancelledAt)));
  }

  return c.json({ ok: true });
});

// Claim a guest registration into the signed-in member's account (only if unclaimed)
ticketActionRoutes.post('/tickets/:token/claim', async (c) => {
  const user = c.get('user');
  if (!user) {
    return jsonError(c, 401, 'UNAUTHORIZED', 'Sign in first to add this ticket to your account.');
  }

  const verified = await verifyToken(c.req.param('token'), c.env.TOKEN_SECRET, ['manage']);
  if (!verified) return jsonError(c, 403, 'FORBIDDEN', 'Invalid private link.');

  const db = c.get('db');
  const claimed = await db
    .update(submissions)
    .set({ userId: user.id, updatedAt: Date.now() })
    .where(and(eq(submissions.id, verified.sid), isNull(submissions.userId)))
    .returning({ id: submissions.id })
    .get();

  if (!claimed) {
    const existing = await db
      .select({ userId: submissions.userId })
      .from(submissions)
      .where(eq(submissions.id, verified.sid))
      .get();

    if (!existing) {
      return jsonError(c, 404, 'NOT_FOUND', 'Registration not found.');
    }
    if (existing.userId === user.id) {
      return c.json({ ok: true, alreadyClaimed: true });
    }
    return jsonError(
      c,
      409,
      'CONFLICT',
      'This registration is already linked to another account.',
    );
  }

  return c.json({ ok: true });
});
