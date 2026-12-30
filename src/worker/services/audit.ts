import type { AppDb } from '../db';
import { auditLog } from '../db/schema';
import { randomId } from './crypto';

export async function writeAudit(
  db: AppDb,
  entry: {
    actorUserId: string | null;
    actorLabel: string;
    action: string;
    targetType: string;
    targetId: string;
    details?: string;
  },
): Promise<void> {
  await db.insert(auditLog).values({
    id: randomId('aud'),
    actorUserId: entry.actorUserId,
    actorLabel: entry.actorLabel,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    details: (entry.details ?? '').slice(0, 1000),
    createdAt: Date.now(),
  });
}
