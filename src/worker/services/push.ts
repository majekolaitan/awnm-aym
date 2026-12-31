import { buildPushPayload, type PushSubscription as WebPushSub } from '@block65/webcrypto-web-push';
import { eq } from 'drizzle-orm';
import type { AppDb } from '../db';
import { pushSubscriptions } from '../db/schema';
import type { Env } from '../env';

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