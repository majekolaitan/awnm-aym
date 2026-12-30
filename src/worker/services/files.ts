import { eq, sql } from 'drizzle-orm';
import {
  KV_FLYER_STOP_BYTES,
  KV_RECEIPT_STOP_BYTES,
  MAX_FLYER_BYTES,
  MAX_RECEIPT_IMAGE_BYTES,
  MAX_RECEIPT_PDF_BYTES,
} from '../../shared/constants';
import type { AppDb } from '../db';
import { storedFiles, usageCounters } from '../db/schema';
import { randomId } from './crypto';

export function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export function isPdfBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

export async function getKvBytesUsed(db: AppDb): Promise<number> {
  const row = await db
    .select({ value: usageCounters.value })
    .from(usageCounters)
    .where(sql`${usageCounters.day} = 'global' AND ${usageCounters.counter} = 'kv_bytes'`)
    .get();
  return row?.value ?? 0;
}

async function adjustKvBytes(db: AppDb, deltaBytes: number): Promise<void> {
  const now = Date.now();
  await db
    .insert(usageCounters)
    .values({
      day: 'global',
      counter: 'kv_bytes',
      value: Math.max(0, deltaBytes),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [usageCounters.day, usageCounters.counter],
      set: {
        value: sql`MAX(0, ${usageCounters.value} + ${deltaBytes})`,
        updatedAt: now,
      },
    });
}

export type FileStoreResult =
  | { ok: true; key: string; contentType: string; sizeBytes: number }
  | { ok: false; code: 'INVALID_TYPE' | 'TOO_LARGE' | 'STORAGE_FULL'; message: string };

export async function storeFlyer(
  kv: KVNamespace,
  db: AppDb,
  bytes: Uint8Array,
): Promise<FileStoreResult> {
  if (!isJpegBytes(bytes)) {
    return { ok: false, code: 'INVALID_TYPE', message: 'Flyer must be a JPEG image.' };
  }
  if (bytes.byteLength > MAX_FLYER_BYTES) {
    return { ok: false, code: 'TOO_LARGE', message: 'Flyer must be 200 KB or smaller.' };
  }
  const used = await getKvBytesUsed(db);
  if (used + bytes.byteLength > KV_FLYER_STOP_BYTES) {
    return {
      ok: false,
      code: 'STORAGE_FULL',
      message: 'File storage is full. You can still publish without a flyer.',
    };
  }

  const key = `flyer/${randomId('fl')}.jpg`;
  await kv.put(key, bytes, { metadata: { contentType: 'image/jpeg', kind: 'flyer' } });
  await db.insert(storedFiles).values({
    key,
    kind: 'flyer',
    sizeBytes: bytes.byteLength,
    contentType: 'image/jpeg',
    deleteAfter: null,
    createdAt: Date.now(),
  });
  await adjustKvBytes(db, bytes.byteLength);

  return { ok: true, key, contentType: 'image/jpeg', sizeBytes: bytes.byteLength };
}

export async function storeReceipt(
  kv: KVNamespace,
  db: AppDb,
  bytes: Uint8Array,
  eventEndAtMs: number,
): Promise<FileStoreResult> {
  let contentType: string;
  let ext: string;

  if (isJpegBytes(bytes)) {
    if (bytes.byteLength > MAX_RECEIPT_IMAGE_BYTES) {
      return { ok: false, code: 'TOO_LARGE', message: 'Receipt image must be 200 KB or smaller.' };
    }
    contentType = 'image/jpeg';
    ext = 'jpg';
  } else if (isPdfBytes(bytes)) {
    if (bytes.byteLength > MAX_RECEIPT_PDF_BYTES) {
      return { ok: false, code: 'TOO_LARGE', message: 'Receipt PDF must be 500 KB or smaller.' };
    }
    contentType = 'application/pdf';
    ext = 'pdf';
  } else {
    return { ok: false, code: 'INVALID_TYPE', message: 'Receipt must be a JPEG image or PDF file.' };
  }

  const used = await getKvBytesUsed(db);
  if (used + bytes.byteLength > KV_RECEIPT_STOP_BYTES) {
    return {
      ok: false,
      code: 'STORAGE_FULL',
      message: 'Receipt storage is full. Submit your bank transaction reference instead.',
    };
  }

  const key = `receipt/${randomId('rc')}.${ext}`;
  const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
  await kv.put(key, bytes, { metadata: { contentType, kind: 'receipt' } });
  await db.insert(storedFiles).values({
    key,
    kind: 'receipt',
    sizeBytes: bytes.byteLength,
    contentType,
    deleteAfter: eventEndAtMs + ninetyDaysMs,
    createdAt: Date.now(),
  });
  await adjustKvBytes(db, bytes.byteLength);

  return { ok: true, key, contentType, sizeBytes: bytes.byteLength };
}

export async function deleteStoredFile(
  kv: KVNamespace,
  db: AppDb,
  key: string,
): Promise<void> {
  const existing = await db.select().from(storedFiles).where(eq(storedFiles.key, key)).get();
  await kv.delete(key);
  if (existing) {
    await db.delete(storedFiles).where(eq(storedFiles.key, key));
    await adjustKvBytes(db, -existing.sizeBytes);
  }
}
