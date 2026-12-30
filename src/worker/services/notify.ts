import type { AppDb } from '../db';
import { jobs, notifications } from '../db/schema';
import { randomId } from './crypto';

export type AudienceType =
  | 'unit_feed'
  | 'event_date'
  | 'unit_leaders'
  | 'person'
  | 'mission_admins';

export async function createNotification(
  db: AppDb,
  opts: {
    audienceType: AudienceType;
    audienceId: string;
    type: string;
    title: string;
    body: string;
    link: string;
  },
): Promise<string> {
  const id = randomId('nt');
  await db.insert(notifications).values({
    id,
    audienceType: opts.audienceType,
    audienceId: opts.audienceId,
    type: opts.type,
    title: opts.title.slice(0, 140),
    body: opts.body.slice(0, 500),
    link: opts.link.slice(0, 300),
    createdAt: Date.now(),
  });
  return id;
}

export async function enqueueJob(
  db: AppDb,
  opts: {
    dedupeKey: string;
    type:
      | 'push_broadcast'
      | 'reminder'
      | 'event_changed'
      | 'proof_submitted'
      | 'new_event_push'
      | 'person_push'
      | 'hold_warning'
      | 'hold_expired'
      | 'event_bank_changed'
      | 'payment_update';
    payload: Record<string, unknown>;
    runAt?: number;
  },
): Promise<void> {
  const now = Date.now();
  await db
    .insert(jobs)
    .values({
      id: randomId('job'),
      dedupeKey: opts.dedupeKey,
      type: opts.type,
      payloadJson: JSON.stringify(opts.payload),
      runAt: opts.runAt ?? now,
      position: 0,
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: jobs.dedupeKey });
}

export async function wakeSender(senderNs: DurableObjectNamespace): Promise<void> {
  const id = senderNs.idFromName('singleton');
  const stub = senderNs.get(id);
  await stub.fetch('https://internal/wake', { method: 'POST' });
}

export async function refreshCatalogue(catalogueNs: DurableObjectNamespace): Promise<void> {
  const id = catalogueNs.idFromName('singleton');
  const stub = catalogueNs.get(id);
  await stub.fetch('https://internal/rebuild', { method: 'POST' });
}
