import { and, eq, gte, or, sql } from 'drizzle-orm';
import { findClashes } from '../../../../shared/clashes';
import { formatDateTime } from '../../../../shared/format';
import type { expand } from '../../../../shared/recurrence';
import type { Unit } from '../../../../shared/types';
import { events } from '../../../db/schema';
import { randomId } from '../../../services/crypto';
import { loadEventsWithFamiliesAndExceptions, mapPublicEvent } from '../../../services/events';
import { createNotification, enqueueJob } from '../../../services/notify';
import type { AppDb } from '../shared';
import { clip } from './helpers';

export async function notifyOverlapLeaders(
  rawDb: D1Database,
  db: AppDb,
  allUnits: Unit[],
  candidateEv: ReturnType<typeof mapPublicEvent>,
  candidateOccurrenceOnly?: ReturnType<typeof expand>[number],
) {
  const now = Date.now();
  const existingRows = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.status, 'published'),
        or(gte(events.endAt, now), sql`${events.recurrenceJson} IS NOT NULL`),
      ),
    );
  const rel = await loadEventsWithFamiliesAndExceptions(db, existingRows);
  const existingPub = existingRows
    .map((r) => {
      const data = rel.get(r.id);
      return data ? mapPublicEvent(r, data.fam, data.excs) : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const clashes = findClashes({
    candidate: candidateEv,
    candidateOccurrenceOnly,
    existingEvents: existingPub,
    units: allUnits,
    fromMs: Date.now(),
  });

  const seenUnits = new Set<string>();
  const notifItems: Array<{
    id: string;
    audienceType: string;
    audienceId: string;
    type: string;
    title: string;
    body: string;
    link: string;
    createdAt: number;
  }> = [];

  for (const b of clashes.below) {
    const key = `${b.unitId}:${b.eventId}`;
    if (seenUnits.has(key)) continue;
    seenUnits.add(key);
    notifItems.push({
      id: randomId('nt'),
      audienceType: 'unit_leaders',
      audienceId: b.unitId,
      type: 'overlap_notice',
      title: 'Higher-unit event overlaps yours',
      body: clip(
        `${candidateEv.title} (${formatDateTime(candidateOccurrenceOnly?.startAt ?? candidateEv.startAt)}) overlaps ${b.title}. Open Manage to cancel that date if needed.`,
        500,
      ),
      link: clip(`/manage/events/${b.eventId}`, 300),
      createdAt: now,
    });
  }

  if (notifItems.length === 0) return;

  await rawDb
    .prepare(
      `INSERT INTO notifications (
         id, audience_type, audience_id, type, title, body, link, created_at
       )
       SELECT
         json_extract(value, '$.id'),
         json_extract(value, '$.audienceType'),
         json_extract(value, '$.audienceId'),
         json_extract(value, '$.type'),
         json_extract(value, '$.title'),
         json_extract(value, '$.body'),
         json_extract(value, '$.link'),
         json_extract(value, '$.createdAt')
       FROM json_each(?)`,
    )
    .bind(JSON.stringify(notifItems))
    .run();
}

export async function notifyNewPublishedEvent(
  db: AppDb,
  params: {
    unit: Unit;
    eventId: string;
    title: string;
    startAt: number;
    venue: string;
    slug: string;
    code: string;
  },
) {
  const { unit, eventId, title, startAt, venue, slug, code } = params;
  await createNotification(db, {
    audienceType: 'unit_feed',
    audienceId: unit.id,
    type: 'new_event',
    title: `New event: ${title}`,
    body: `${formatDateTime(startAt)}${venue ? ` · ${venue}` : ''}`,
    link: `/e/${slug}-${code}`,
  });
  await enqueueJob(db, {
    dedupeKey: `new_ev:${eventId}`,
    type: 'new_event_push',
    payload: {
      unitId: unit.id,
      eventId,
      title,
      body: `${formatDateTime(startAt)} · ${unit.name}`,
      link: `/e/${slug}-${code}`,
    },
  });
}