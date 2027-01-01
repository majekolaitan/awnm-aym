Yes — **H6 still exists**:

1. **`src/worker/routes/tickets/actions.ts` (`POST /tickets/:token/proof`)** has **no rate limit** per registration, calls `c.req.formData()` directly without capping body size (or checking `fileEntry.size` before `arrayBuffer()`), and never deletes the replaced `sub.receiptKey`.
2. **`src/worker/services/files.ts` (`deleteStoredFile`)** reads `stored_files` and then deletes it separately, so two concurrent deletes for the same key would double-decrement `kv_bytes`.

---

### Fix

#### 1. `src/worker/auth/middleware.ts`
Add `413` to `jsonError`'s allowed status codes:

```ts
export function jsonError(
  c: Context<AppEnv>,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503 | 500,
  code: ErrorCode,
  message: string,
  fields?: Record<string, string>,
): Response {
```

---

#### 2. `src/worker/services/files.ts`
Make `deleteStoredFile` atomically claim the `stored_files` row via `DELETE ... RETURNING` so concurrent deletes can never double-decrement `kv_bytes`:

```ts
export async function deleteStoredFile(
  kv: KVNamespace,
  db: AppDb,
  key: string,
): Promise<void> {
  const deleted = await db
    .delete(storedFiles)
    .where(eq(storedFiles.key, key))
    .returning({ sizeBytes: storedFiles.sizeBytes })
    .get();
  await kv.delete(key);
  if (deleted) {
    await adjustKvBytes(db, -deleted.sizeBytes);
  }
}
```

---

#### 3. `src/worker/routes/tickets/actions.ts`
Add:
- Per-registration rate limit (`5` uploads/hour via `checkRateLimit`) before parsing the body.
- Pre-parse body size cap (`MAX_RECEIPT_PDF_BYTES + 64 * 1024`) checking `Content-Length` first and also stream-capping bytes if `Content-Length` is omitted or spoofed, plus checking `fileEntry.size` before `arrayBuffer()`.
- Atomic conditional `UPDATE` checking status, hold expiry, and `receipt_key IS ?`:
  - On success, delete the previous replaced receipt file (`previousReceiptKey`).
  - On conflict (`meta.changes === 0`), delete the newly uploaded file (`newlyUploadedKey`) so nothing is orphaned.

```ts
import { and, eq, sql } from 'drizzle-orm';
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
```

Then replace the upload handler body inside `ticketActionRoutes.post('/tickets/:token/proof', ...)`:

```ts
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
```

---

### Notes
- A single reservation can no longer upload more than 5 proofs per hour, so leader notification spam is bounded too.
- Old receipts are only deleted **after** both `storeReceipt` and the conditional `submissions` `UPDATE` succeed, so a failed or racing upload never destroys an existing valid receipt or leaks a new file.
- Rejecting oversized bodies both via `Content-Length` and while streaming handles chunked requests with missing or spoofed `Content-Length`.