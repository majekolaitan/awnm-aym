import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import {
  formatLagosDateKey,
  lagosLocalToUtcMs,
  normalizeNigerianPhone,
} from '../../../../shared/format';
import { canManageUnitEvents } from '../../../../shared/permissions';
import { dayBeforeDateKey, expand } from '../../../../shared/recurrence';
import { eventExceptionWriteSchema, eventWriteSchema } from '../../../../shared/schemas';
import { jsonError, type AppEnv } from '../../../auth/middleware';
import { events, eventFamilies, exceptions, submissions } from '../../../db/schema';
import { randomId } from '../../../services/crypto';
import { mapPublicEvent } from '../../../services/events';
import { refreshCatalogue, wakeSender } from '../../../services/notify';
import {
  cancelAndNotifyOccurrenceSubmissions,
  notifyOccurrenceUpdated,
  notifyOverlapLeaders,
} from '../event-notifications';
import { eventContentFields, getAllUnits, type AppDb } from '../shared';
import { auditClashOverride, buildMovedOccurrence } from './helpers';

export const eventSeriesRoutes = new Hono<AppEnv>();

function expandDatesForSplit(
  candidatePub: ReturnType<typeof mapPublicEvent>,
  inputStartAt: number,
  splitDate: string,
  futureLive: ReadonlyArray<{ occurrenceKey: string }>,
  oldExcs: ReadonlyArray<typeof exceptions.$inferSelect>,
): Map<string, string> {
  // Expand across chunked 185-day windows up to the furthest live registration / exception (max 2 years)
  let maxTargetMs = inputStartAt + 185 * 86400000;
  for (const r of futureLive) {
    const dk = r.occurrenceKey.slice(0, 10);
    const parsedMs = Date.parse(`${dk}T00:00:00Z`);
    if (!Number.isNaN(parsedMs) && parsedMs + 7 * 86400000 > maxTargetMs) {
      maxTargetMs = Math.min(inputStartAt + 730 * 86400000, parsedMs + 7 * 86400000);
    }
  }
  for (const ex of oldExcs) {
    const dk = ex.occurrenceKey.slice(0, 10);
    if (dk < splitDate) continue;
    const parsedMs = Date.parse(`${dk}T00:00:00Z`);
    if (!Number.isNaN(parsedMs) && parsedMs + 7 * 86400000 > maxTargetMs) {
      maxTargetMs = Math.min(inputStartAt + 730 * 86400000, parsedMs + 7 * 86400000);
    }
  }

  const newDates = new Map<string, string>();
  let cursor = inputStartAt - 86400000;
  while (cursor < maxTargetMs) {
    const windowEnd = Math.min(maxTargetMs, cursor + 185 * 86400000);
    const chunk = expand(candidatePub, [], cursor, windowEnd);
    for (const o of chunk) {
      if (o.originalDate >= splitDate) {
        newDates.set(o.originalDate, o.occurrenceKey);
      }
    }
    cursor = windowEnd;
  }
  return newDates;
}

async function migrateSplitRecords(
  db: AppDb,
  params: {
    oldEventId: string;
    newEventId: string;
    splitDate: string;
    newDates: Map<string, string>;
    oldExcs: ReadonlyArray<typeof exceptions.$inferSelect>;
    now: number;
  },
) {
  const { oldEventId, newEventId, splitDate, newDates, oldExcs, now } = params;

  for (const [dateKey, newOccKey] of newDates.entries()) {
    if (dateKey < splitDate) continue;
    await db
      .update(submissions)
      .set({ eventId: newEventId, occurrenceKey: newOccKey, updatedAt: now })
      .where(
        and(
          eq(submissions.eventId, oldEventId),
          sql`substr(${submissions.occurrenceKey}, 1, 10) >= ${splitDate}`,
          sql`substr(${submissions.occurrenceKey}, 1, 10) = ${dateKey}`,
        ),
      );
  }

  for (const ex of oldExcs) {
    const dKey = ex.occurrenceKey.slice(0, 10);
    if (dKey >= splitDate && newDates.has(dKey)) {
      await db.insert(exceptions).values({
        ...ex,
        eventId: newEventId,
        occurrenceKey: newDates.get(dKey)!,
        updatedAt: now,
      });
    }
  }
}

// Edit or cancel a single occurrence of a series ("This occurrence only")
eventSeriesRoutes.put('/events/:id/exceptions', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');

  const existing = await db.select().from(events).where(eq(events.id, id)).get();
  if (!existing) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const allUnits = await getAllUnits(db);
  const unit = allUnits.find((u) => u.id === existing.unitId);
  if (!unit || !canManageUnitEvents(user.assignments, user.isSuperAdmin, unit)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot edit this event.');
  }

  const parsed = v.safeParse(eventExceptionWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Invalid exception.');
  }
  const input = parsed.output;
  const now = Date.now();

  // Past occurrences cannot be changed (Spec §6)
  const occMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(input.occurrenceKey);
  if (occMatch) {
    const occStartMs = lagosLocalToUtcMs(
      Number(occMatch[1]),
      Number(occMatch[2]),
      Number(occMatch[3]),
      Number(occMatch[4]),
      Number(occMatch[5]),
    );
    if (occStartMs < now) {
      return jsonError(c, 409, 'CONFLICT', 'Past occurrences cannot be changed.');
    }
  }

  const exceptionFields = {
    cancelled: input.cancelled,
    reason: input.reason,
    startAt: input.startAt,
    endAt: input.endAt,
    allDay: input.allDay,
    venue: input.venue,
    town: input.town,
    street: input.street,
    state: input.state,
    onlineOnly: input.onlineOnly,
    onlineLink: input.onlineLink,
    title: input.title,
    description: input.description,
    updatedAt: now,
  };

  await db
    .insert(exceptions)
    .values({
      eventId: id,
      occurrenceKey: input.occurrenceKey,
      ...exceptionFields,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: [exceptions.eventId, exceptions.occurrenceKey],
      set: exceptionFields,
    });

  if (input.clashOverride) {
    await auditClashOverride(
      db,
      user,
      id,
      `Updated occurrence ${input.occurrenceKey} with clash warning acknowledged`,
    );
  }

  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.id, existing.familyId))
    .get();

  if (input.cancelled) {
    await cancelAndNotifyOccurrenceSubmissions(db, {
      eventId: id,
      fam,
      eventTitle: existing.title,
      occurrenceKey: input.occurrenceKey,
      reason: input.reason,
      now,
    });
  } else if (fam) {
    await notifyOccurrenceUpdated(db, {
      eventId: id,
      fam,
      occurrenceKey: input.occurrenceKey,
      title: input.title ?? existing.title,
      startAt: input.startAt,
      venue: input.venue,
      now,
    });
  }

  c.executionCtx.waitUntil(
    (async () => {
      if (!input.cancelled && input.startAt !== null && fam) {
        const { pubEv, movedOcc } = buildMovedOccurrence(existing, fam, input, input.startAt);
        await notifyOverlapLeaders(db, allUnits, pubEv, movedOcc);
      }
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );

  return c.json({ ok: true });
});

// Split series ("This and following") keeping the same familyId/public link
eventSeriesRoutes.post('/events/:id/split', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');

  const existing = await db.select().from(events).where(eq(events.id, id)).get();
  if (!existing || !existing.recurrenceJson) {
    return jsonError(c, 404, 'NOT_FOUND', 'Series not found.');
  }

  const allUnits = await getAllUnits(db);
  const unit = allUnits.find((u) => u.id === existing.unitId);
  if (!unit || !canManageUnitEvents(user.assignments, user.isSuperAdmin, unit)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot edit this series.');
  }

  const rawBody = (await c.req.json().catch(() => ({}))) as {
    splitDate?: string;
    event?: unknown;
    clashOverride?: boolean;
  };
  const splitDate = (rawBody.splitDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(splitDate)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Valid split date (YYYY-MM-DD) is required.');
  }

  const parsed = v.safeParse(eventWriteSchema, rawBody.event);
  if (!parsed.success || !parsed.output.recurrence) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide valid series details.');
  }
  const input = parsed.output;
  const now = Date.now();
  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.id, existing.familyId))
    .get();
  if (!fam) return jsonError(c, 404, 'NOT_FOUND', 'Event family not found.');

  const contactPhone = normalizeNigerianPhone(input.contactPhone) ?? existing.contactPhone;
  const feeKobo = input.registration.feeNaira * 100;

  // On the first occurrence, "This and following" edits the whole series (Spec §6)
  const firstDateKey = formatLagosDateKey(existing.startAt);
  if (splitDate <= firstDateKey) {
    await db
      .update(events)
      .set({
        ...eventContentFields(input, contactPhone, feeKobo),
        timezone: 'Africa/Lagos',
        regHoldHours: feeKobo > 0 ? input.registration.holdHours : null,
        version: existing.version + 1,
        updatedAt: now,
      })
      .where(eq(events.id, id));

    if (rawBody.clashOverride) {
      await auditClashOverride(
        db,
        user,
        id,
        `Updated whole series from first occurrence (${splitDate}) with clash warning acknowledged`,
      );
    }

    c.executionCtx.waitUntil(
      (async () => {
        const updatedRow = await db.select().from(events).where(eq(events.id, id)).get();
        if (updatedRow) {
          await notifyOverlapLeaders(db, allUnits, mapPublicEvent(updatedRow, fam, []));
        }
        await refreshCatalogue(c.env.CATALOGUE);
        await wakeSender(c.env.SENDER);
      })(),
    );
    return c.json({ ok: true, editedWholeSeries: true });
  }

  // When splitting after the first occurrence, the new segment cannot start before splitDate
  const newStartDateKey = formatLagosDateKey(input.startAt);
  if (newStartDateKey < splitDate) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      `Start date for this and following occurrences must be on or after ${splitDate}.`,
      { startAt: `Must be on or after ${splitDate}.` },
    );
  }
  if (input.endAt <= input.startAt) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'End time must be after start time.', {
      endAt: 'End time must be after start time.',
    });
  }

  // Block removing future dates that have live registrations
  const futureLive = await db
    .select({ occurrenceKey: submissions.occurrenceKey })
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, id),
        sql`${submissions.occurrenceKey} >= ${splitDate}`,
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  const newEventId = randomId('ev');
  const candidatePub = mapPublicEvent(
    {
      ...existing,
      id: newEventId,
      startAt: input.startAt,
      endAt: input.endAt,
      recurrenceJson: JSON.stringify(input.recurrence),
      seriesEndDate: null,
    },
    fam,
    [],
  );

  const oldExcs = await db.select().from(exceptions).where(eq(exceptions.eventId, id));
  const newDates = expandDatesForSplit(candidatePub, input.startAt, splitDate, futureLive, oldExcs);

  for (const r of futureLive) {
    const dKey = r.occurrenceKey.slice(0, 10);
    if (!newDates.has(dKey)) {
      return jsonError(
        c,
        409,
        'CONFLICT',
        `Cancel ${dKey} first — it has live registrations and would be removed by this change.`,
      );
    }
  }

  const endOldDate = dayBeforeDateKey(splitDate);
  await db
    .update(events)
    .set({ seriesEndDate: endOldDate, version: existing.version + 1, updatedAt: now })
    .where(eq(events.id, id));

  await db.insert(events).values({
    id: newEventId,
    familyId: existing.familyId,
    unitId: existing.unitId,
    ...eventContentFields(input, contactPhone, feeKobo),
    timezone: 'Africa/Lagos',
    seriesEndDate: null,
    prevEventId: id,
    status: 'published',
    notifyMembers: false,
    notifiedAt: existing.notifiedAt,
    regHoldHours: feeKobo > 0 ? input.registration.holdHours : null,
    version: 1,
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
  });

  await migrateSplitRecords(db, {
    oldEventId: id,
    newEventId,
    splitDate,
    newDates,
    oldExcs,
    now,
  });

  if (rawBody.clashOverride) {
    await auditClashOverride(
      db,
      user,
      newEventId,
      `Split series from ${splitDate} with clash warning acknowledged`,
    );
  }

  c.executionCtx.waitUntil(
    (async () => {
      await notifyOverlapLeaders(db, allUnits, candidatePub);
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );
  return c.json({ ok: true, newEventId });
});