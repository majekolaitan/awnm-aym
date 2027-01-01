import { base64UrlDecode, base64UrlEncode, timingSafeEqual } from './crypto';

export type TokenPurpose = 'view' | 'proof' | 'manage';

export interface SignedTokenPayload {
  p: TokenPurpose;
  sid: string; // submissionId
  aid?: string; // attendeeId (required for view token)
  exp: number; // unix seconds
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const hmacKeyCache = new Map<string, Promise<CryptoKey>>();

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const existing = hmacKeyCache.get(secret);
  if (existing) return existing;

  const pending = crypto.subtle
    .importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    )
    .catch((err) => {
      hmacKeyCache.delete(secret);
      throw err;
    });
  hmacKeyCache.set(secret, pending);
  return pending;
}

export async function signToken(
  payload: SignedTokenPayload,
  secret: string,
): Promise<string> {
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  const sig = base64UrlEncode(new Uint8Array(sigBuf));
  return `${body}.${sig}`;
}

export async function verifyToken(
  token: string,
  secret: string,
  allowedPurposes: ReadonlyArray<TokenPurpose>,
): Promise<SignedTokenPayload | null> {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;
  const body = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);

  const key = await importHmacKey(secret);
  const expectedBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  const expectedSig = base64UrlEncode(new Uint8Array(expectedBuf));

  if (!timingSafeEqual(sig, expectedSig)) return null;

  try {
    const raw = decoder.decode(base64UrlDecode(body));
    const parsed = JSON.parse(raw) as Partial<SignedTokenPayload>;
    if (
      !parsed ||
      typeof parsed.sid !== 'string' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.p !== 'string'
    ) {
      return null;
    }
    if (!allowedPurposes.includes(parsed.p as TokenPurpose)) return null;
    if (parsed.exp * 1000 < Date.now()) return null;
    return {
      p: parsed.p as TokenPurpose,
      sid: parsed.sid,
      aid: typeof parsed.aid === 'string' ? parsed.aid : undefined,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function tokenExpirySeconds(eventEndAtMs: number): number {
  const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
  return Math.floor((eventEndAtMs + ninetyDaysMs) / 1000);
}
