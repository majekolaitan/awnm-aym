import { buildPushPayload, type PushSubscription as WebPushSub } from '@block65/webcrypto-web-push';
import { eq } from 'drizzle-orm';
import type { AppDb } from '../db';
import { pushSubscriptions } from '../db/schema';
import type { Env } from '../env';

const EXACT_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
  'push.api.opera.com',
]);

const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com'];

export function isAllowedPushEndpoint(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  const host = parsed.hostname.toLowerCase();
  if (EXACT_PUSH_HOSTS.has(host)) return true;
  return PUSH_HOST_SUFFIXES.some(
    (suffix) => host.endsWith(suffix) && host.length > suffix.length,
  );
}

export interface PushPayloadData {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

export async function sendWebPushToSub(
  env: Env,
  db: AppDb,
  subRow: { id: string; endpoint: string; p256dh: string; auth: string },
  payload: PushPayloadData,
  opts?: { skipDelete?: boolean },
): Promise<'sent' | 'dead' | 'failed'> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return 'failed';
  }

  if (!isAllowedPushEndpoint(subRow.endpoint)) {
    if (!opts?.skipDelete) {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, subRow.id));
    }
    return 'dead';
  }

  const subscription: WebPushSub = {
    endpoint: subRow.endpoint,
    expirationTime: null,
    keys: {
      p256dh: subRow.p256dh,
      auth: subRow.auth,
    },
  };

  try {
    const req = await buildPushPayload(
      {
        data: JSON.stringify(payload),
        options: {
          ttl: 60 * 60 * 12,
        },
      },
      subscription,
      {
        subject: env.VAPID_SUBJECT || `mailto:${env.MISSION_EMAIL}`,
        publicKey: env.VAPID_PUBLIC_KEY,
        privateKey: env.VAPID_PRIVATE_KEY,
      },
    );

    const res = await fetch(subRow.endpoint, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal: AbortSignal.timeout(5_000),
    });

    if (res.status === 404 || res.status === 410) {
      if (!opts?.skipDelete) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, subRow.id));
      }
      return 'dead';
    }
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}