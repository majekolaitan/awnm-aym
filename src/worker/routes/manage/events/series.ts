import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { MAX_EVENT_DURATION_DAYS, MAX_SERIES_COUNT } from '../../../../shared/constants';
import {
  formatLagosDateKey,
  formatLagosOccurrenceKey,
  isValidHttpUrl,
  lagosLocalToUtcMs,
  parseDateKey,
} from '../../../../shared/format';
import { canManageUnitEvents } from '../../../../shared/permissions';
import {
  dayBeforeDateKey,
  describeRule,
  expand,
  findOccurrenceByKey,
} from '../../../../shared/recurrence';
import { eventExceptionWriteSchema, eventWriteSchema } from '../../../../shared/schemas';
import { jsonError, type AppEnv } from '../../../auth/middleware';
import { events, eventFamilies, exceptions, submissions } from '../../../db/schema';
import { randomId } from '../../../services/crypto';
import { mapPublicEvent } from '../../../services/events';
import { refreshCatalogue, wakeSender } from '../../../services/notify';
import {
  buildCancelAndNotifyOccurrenceStatements,
  buildEventBankChangedStatementsIfChanged,
  buildEventScheduleChangedStatements,
  buildNotifyOccurrenceUpdatedStatements,
  notifyEventScheduleChanged,
  notifyOverlapLeaders,
} from '../event-notifications';
import { extractValidationFields, getAllUnits } from '../shared';
import {
  buildEventUpdateStatement,
  buildKeyRemapStatements,
  buildMovedOccurrence,
  computeEffectiveSeriesEndDate,
  expandOriginalDateToKeyMap,
  hasLocationOrScheduleChanged,
  planWholeSeriesScheduleMigration,
  validateEventDomain,
  validateFlyerKey,
} from './helpers';

export const eventSeriesRoutes = new Hono<AppEnv>();

function buildSplitDateMapJson(newDates: Map<string, string>, splitDate: string): string {
  const mapObj: Record<string, string> = {};
  for (const [dateKey, newOccKey] of newDates.entries()) {
    if (dateKey >= splitDate) {
      mapObj[dateKey] = newOccKey;
    }
  }
  return JSON.stringify(mapObj);
}

const MS_PER_DAY = 86400000;

function countOccurrencesBeforeDate(
  evPub: ReturnType<typeof mapPublicEvent>,
  splitDateKey: string,
): number {
  const [sy, sm, sd] = parseDateKey(splitDateKey);
  const splitMidnightMs = lagosLocalToUtcMs(sy, sm, sd, 0, 0);
  if (splitMidnightMs <= evPub.startAt) return 0;

  let cursor = evPub.startAt - MS_PER_DAY;
  let count = 0;
  let safety = 0;
  const seenKeys = new Set<string>();

  while (cursor < splitMidnightMs && count < MAX_SERIES_COUNT && safety < 300) {
    safety++;
    const windowEnd = Math.min(splitMidnightMs, cursor + 185 * MS_PER_DAY);
    const chunk = expand(evPub, [], cursor, windowEnd);
    for (const occ of chunk) {
      if (occ.originalDate < splitDateKey && !seenKeys.has(occ.occurrenceKey)) {
        seenKeys.add(occ.occurrenceKey);
        count++;
        if (count >= MAX_SERIES_COUNT) break;
      }
    }
    cursor = windowEnd;
  }

  return count;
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

  if (existing.status !== 'published') {
    return jsonError(c, 409, 'CONFLICT', 'Exceptions can only be edited on published series.');
  }
  if (!existing.recurrenceJson) {
    return jsonError(c, 409, 'CONFLICT', 'Exceptions apply only to recurring series.');
  }

  const parsed = v.safeParse(eventExceptionWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Invalid exception.');
  }
  const input = parsed.output;
  const now = Date.now();

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.occurrenceKey)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid occurrence key.');
  }

  const occMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(input.occurrenceKey)!;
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

  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.id, existing.familyId))
    .get();
  if (!fam) {
    return jsonError(c, 404, 'NOT_FOUND', 'Event family not found.');
  }

  const baseOcc = findOccurrenceByKey(mapPublicEvent(existing, fam, []), input.occurrenceKey);
  if (!baseOcc) {
    return jsonError(c, 404, 'NOT_FOUND', 'Occurrence date is not part of this series.');
  }

  const baseDurationMs = Math.max(60 * 1000, existing.endAt - existing.startAt);
  const effStart = input.startAt ?? baseOcc.startAt;
  const effEnd =
    input.endAt ??
    (input.startAt !== null ? input.startAt + baseDurationMs : baseOcc.endAt);
  const effOnlineOnly = input.onlineOnly ?? existing.onlineOnly;
  const effOnlineLink = (input.onlineLink ?? existing.onlineLink).trim();
  const effVenue = (input.venue ?? existing.venue).trim();
  const effTown = (input.town ?? existing.town).trim();

  if (!input.cancelled) {
    if (effEnd <= effStart) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'End time must be after start time.', {
        endAt: 'End time must be after start time.',
      });
    }
    if (effEnd - effStart > MAX_EVENT_DURATION_DAYS * 86400000) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'An occurrence cannot last more than 31 days.', {
        endAt: 'An occurrence cannot last more than 31 days.',
      });
    }
    if (effOnlineOnly && (!effOnlineLink || !isValidHttpUrl(effOnlineLink))) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Online-only events need an https link.', {
        onlineLink: 'Enter a valid https:// link.',
      });
    }
    if (!effOnlineOnly && effOnlineLink && !isValidHttpUrl(effOnlineLink)) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Online link must start with https://.', {
        onlineLink: 'Enter a valid https:// link.',
      });
    }
    if (!effOnlineOnly && (!effVenue || !effTown)) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter venue and town, or tick Online only.');
    }
  }

  const allDayChanged = input.allDay !== null && input.allDay !== existing.allDay;
  const onlineOnlyChanged =
    input.onlineOnly !== null && input.onlineOnly !== existing.onlineOnly;

  const normStartAt =
    !input.cancelled &&
    (allDayChanged || (input.startAt !== null && input.startAt !== baseOcc.startAt))
      ? input.startAt
      : null;
  const normEndAt =
    !input.cancelled &&
    (allDayChanged || (input.endAt !== null && input.endAt !== baseOcc.endAt))
      ? input.endAt
      : null;
  const normAllDay = !input.cancelled && allDayChanged ? input.allDay : null;
  const normOnlineOnly = !input.cancelled && onlineOnlyChanged ? input.onlineOnly : null;
  const normVenue =
    !input.cancelled &&
    input.venue !== null &&
    (onlineOnlyChanged || input.venue !== existing.venue)
      ? input.venue
      : null;
  const normTown =
    !input.cancelled &&
    input.town !== null &&
    (onlineOnlyChanged || input.town !== existing.town)
      ? input.town
      : null;
  const normStreet =
    !input.cancelled &&
    input.street !== null &&
    (onlineOnlyChanged || input.street !== existing.street)
      ? input.street
      : null;
  const normState =
    !input.cancelled && input.state !== null && input.state !== existing.state
      ? input.state
      : null;
  const normOnlineLink =
    !input.cancelled && input.onlineLink !== null && input.onlineLink !== existing.onlineLink
      ? input.onlineLink
      : null;
  const normTitle =
    !input.cancelled && input.title !== null && input.title !== existing.title
      ? input.title
      : null;
  const normDescription =
    !input.cancelled && input.description !== null && input.description !== existing.description
      ? input.description
      : null;

  const batchStmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO exceptions (
         event_id, occurrence_key, cancelled, reason, start_at, end_at, all_day,
         venue, town, street, state, online_only, online_link, title, description,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (event_id, occurrence_key) DO UPDATE SET
         cancelled = excluded.cancelled,
         reason = excluded.reason,
         start_at = excluded.start_at,
         end_at = excluded.end_at,
         all_day = excluded.all_day,
         venue = excluded.venue,
         town = excluded.town,
         street = excluded.street,
         state = excluded.state,
         online_only = excluded.online_only,
         online_link = excluded.online_link,
         title = excluded.title,
         description = excluded.description,
         updated_at = excluded.updated_at`,
    ).bind(
      id,
      input.occurrenceKey,
      input.cancelled ? 1 : 0,
      input.reason,
      normStartAt,
      normEndAt,
      normAllDay === null ? null : normAllDay ? 1 : 0,
      normVenue,
      normTown,
      normStreet,
      normState,
      normOnlineOnly === null ? null : normOnlineOnly ? 1 : 0,
      normOnlineLink,
      normTitle,
      normDescription,
      now,
      now,
    ),
  ];

  if (input.clashOverride) {
    batchStmts.push(
      c.env.DB.prepare(
        `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
         VALUES (?, ?, ?, 'clash_override', 'event', ?, ?, ?)`,
      ).bind(
        randomId('aud'),
        user.id,
        user.email,
        id,
        `Updated occurrence ${input.occurrenceKey} with clash warning acknowledged`,
        now,
      ),
    );
  }

  if (input.cancelled) {
    batchStmts.push(
      ...buildCancelAndNotifyOccurrenceStatements(c.env.DB, {
        eventId: id,
        fam,
        eventTitle: existing.title,
        occurrenceKey: input.occurrenceKey,
        reason: input.reason,
        now,
      }),
    );
  } else {
    batchStmts.push(
      ...buildNotifyOccurrenceUpdatedStatements(c.env.DB, {
        eventId: id,
        fam,
        occurrenceKey: input.occurrenceKey,
        title: input.title ?? existing.title,
        startAt: effStart,
        venue: effOnlineOnly ? 'Online' : effVenue,
        now,
      }),
    );
  }

  await c.env.DB.batch(batchStmts);

  c.executionCtx.waitUntil(
    (async () => {
      if (!input.cancelled && input.startAt !== null && fam) {
        const { pubEv, movedOcc } = buildMovedOccurrence(existing, fam, input, input.startAt);
        await notifyOverlapLeaders(c.env.DB, db, allUnits, pubEv, movedOcc);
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
  if (existing.status !== 'published') {
    return jsonError(c, 409, 'CONFLICT', 'Only published series can be split.');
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
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      parsed.success ? 'Provide valid series details.' : (parsed.issues[0]?.message || 'Provide valid series details.'),
      parsed.success ? undefined : extractValidationFields(parsed.issues),
    );
  }
  const input = parsed.output;

  if (input.version !== undefined && input.version !== existing.version) {
    return jsonError(
      c,
      409,
      'STALE_VERSION',
      'This series was changed by someone else. Reload and try again.',
    );
  }

  if (input.status === 'draft') {
    return jsonError(
      c,
      409,
      'CONFLICT',
      'Published events cannot be moved back to draft. Cancel or hide instead.',
    );
  }

  const domain = validateEventDomain(input);
  if (!domain.ok) {
    return jsonError(c, 400, 'VALIDATION_ERROR', domain.message, domain.fields);
  }
  const { contactPhone, feeKobo } = domain;

  const flyerCheck = await validateFlyerKey(db, input.flyerKey, existing.flyerKey);
  if (!flyerCheck.ok) {
    return jsonError(c, 400, 'VALIDATION_ERROR', flyerCheck.message, flyerCheck.fields);
  }

  const now = Date.now();
  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.id, existing.familyId))
    .get();
  if (!fam) return jsonError(c, 404, 'NOT_FOUND', 'Event family not found.');
  
  const nextRecurrenceJson = JSON.stringify(input.recurrence);
  const { scheduleChanged, dateOrVenueChanged } = hasLocationOrScheduleChanged(
    existing,
    input,
    nextRecurrenceJson,
  );
  const cutoffOccurrenceKey = formatLagosOccurrenceKey(now);
  const rawDb = c.env.DB;

  // On the first occurrence, "This and following" edits the whole series (Spec §6)
  const firstDateKey = formatLagosDateKey(existing.startAt);
  if (splitDate <= firstDateKey) {
    const nextSeriesEndDate = computeEffectiveSeriesEndDate(
      input.recurrence,
      input.startAt,
      input.endAt,
      input.allDay,
      existing.seriesEndDate,
    );
    let subKeyMap: Record<string, string> = {};
    let excKeyMap: Record<string, string> = {};
    let liveGuard: { minDateKey: string; validDateMapJson: string } | undefined;
    if (scheduleChanged) {
      const plan = await planWholeSeriesScheduleMigration(db, {
        existing,
        fam,
        candidateStartAt: input.startAt,
        candidateEndAt: input.endAt,
        candidateAllDay: input.allDay,
        candidateRecurrenceJson: nextRecurrenceJson,
        now,
      });
      if (!plan.ok) {
        return jsonError(c, 409, 'CONFLICT', plan.message);
      }
      subKeyMap = plan.subKeyMap;
      excKeyMap = plan.excKeyMap;
      if (plan.validDateMapJson !== '{}') {
        liveGuard = { minDateKey: plan.minDateKey, validDateMapJson: plan.validDateMapJson };
      }
    }

    const nextVersion = existing.version + 1;
    const batchStmts: D1PreparedStatement[] = [
      buildEventUpdateStatement(rawDb, {
        id,
        expectedVersion: existing.version,
        expectedStatus: 'published',
        input,
        contactPhone,
        feeKobo,
        timezone: 'Africa/Lagos',
        status: 'published',
        notifiedAt: existing.notifiedAt,
        seriesEndDate: nextSeriesEndDate,
        liveGuard,
        now,
      }),
      ...buildKeyRemapStatements(rawDb, {
        eventId: id,
        subKeyMap,
        excKeyMap,
        updatedAt: now,
        guardVersion: nextVersion,
      }),
      ...buildEventBankChangedStatementsIfChanged(rawDb, {
        existing,
        nextBank: input.bank,
        actor: user,
        unit,
        eventId: id,
        title: input.title,
        now,
        guardVersion: nextVersion,
      }),
    ];

    if (rawBody.clashOverride) {
      batchStmts.push(
        rawDb
          .prepare(
            `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
             SELECT ?, ?, ?, 'clash_override', 'event', ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM events WHERE id = ? AND version = ? AND updated_at = ?
             )`,
          )
          .bind(
            randomId('aud'),
            user.id,
            user.email,
            id,
            `Updated whole series from first occurrence (${splitDate}) with clash warning acknowledged`,
            now,
            id,
            nextVersion,
            now,
          ),
      );
    }

    const [updateResult] = await rawDb.batch(batchStmts);
    if (!updateResult?.meta?.changes || updateResult.meta.changes === 0) {
      return jsonError(
        c,
        409,
        'STALE_VERSION',
        'This series was changed by someone else. Reload and try again.',
      );
    }

    if (dateOrVenueChanged) {
      await notifyEventScheduleChanged(rawDb, {
        eventId: id,
        fam,
        isSeries: true,
        title: input.title,
        startAt: input.startAt,
        allDay: input.allDay,
        venue: input.onlineOnly ? 'Online' : input.venue,
        origin: c.get('origin'),
        now,
        scheduleNote: describeRule(input.recurrence, input.startAt),
        cutoffOccurrenceKey,
      });
    }

    c.executionCtx.waitUntil(
      (async () => {
        const updatedRow = await db.select().from(events).where(eq(events.id, id)).get();
        if (updatedRow) {
          await notifyOverlapLeaders(rawDb, db, allUnits, mapPublicEvent(updatedRow, fam, []));
        }
        await refreshCatalogue(c.env.CATALOGUE);
        await wakeSender(c.env.SENDER);
      })(),
    );
    return c.json({ ok: true, editedWholeSeries: true });
  }

  const todayKey = formatLagosDateKey(now);
  if (splitDate < todayKey) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Split date cannot be in the past.');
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

  if (existing.seriesEndDate && splitDate > existing.seriesEndDate) {
    return jsonError(
      c,
      409,
      'CONFLICT',
      `This series segment ends on ${existing.seriesEndDate}. Edit the following segment instead.`,
    );
  }

  // Block removing future dates that have live registrations
  const futureLive = await db
    .selectDistinct({ occurrenceKey: submissions.occurrenceKey })
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, id),
        sql`${submissions.occurrenceKey} >= ${splitDate}`,
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  const newEventId = randomId('ev');
  const baseRecurrence = input.recurrence;
  if (!baseRecurrence) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide valid series details.');
  }
  let effectiveRecurrence = baseRecurrence;
  let effectiveRecurrenceJson = nextRecurrenceJson;
  if (baseRecurrence.endMode === 'count' && typeof baseRecurrence.count === 'number') {
    const existingPub = mapPublicEvent(existing, fam, []);
    const priorCount = countOccurrencesBeforeDate(existingPub, splitDate);
    const remainingCount = baseRecurrence.count - priorCount;
    if (remainingCount < 1) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'No occurrences remain with that count after splitting.',
      );
    }
    effectiveRecurrence = { ...baseRecurrence, count: remainingCount };
    effectiveRecurrenceJson = JSON.stringify(effectiveRecurrence);
  }

  const candidatePub = mapPublicEvent(
    {
      ...existing,
      id: newEventId,
      startAt: input.startAt,
      endAt: input.endAt,
      allDay: input.allDay,
      recurrenceJson: effectiveRecurrenceJson,
      seriesEndDate: existing.seriesEndDate,
    },
    fam,
    [],
  );

  const oldExcs = await db.select().from(exceptions).where(eq(exceptions.eventId, id));
  const newDates = expandOriginalDateToKeyMap(
    candidatePub,
    splitDate,
    input.startAt,
    futureLive,
    oldExcs,
  );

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
  const dateMapJson = buildSplitDateMapJson(newDates, splitDate);
  const newSeriesEndDate = computeEffectiveSeriesEndDate(
    effectiveRecurrence,
    input.startAt,
    input.endAt,
    input.allDay,
    existing.seriesEndDate,
  );
  const nextVersion = existing.version + 1;

  // Execute series truncation, new segment insert, submission/exception remapping,
  // notifications, and optional audit log atomically in one set-based D1 batch.
  const batchStmts: D1PreparedStatement[] = [
    rawDb
      .prepare(
        `UPDATE events
         SET series_end_date = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND version = ? AND status = 'published'
           AND NOT EXISTS (
             SELECT 1 FROM submissions s
             WHERE s.event_id = events.id
               AND s.status IN ('pending_payment', 'proof_submitted', 'confirmed')
               AND substr(s.occurrence_key, 1, 10) >= ?
               AND substr(s.occurrence_key, 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
               AND json_extract(?, '$."' || substr(s.occurrence_key, 1, 10) || '"') IS NULL
           )`,
      )
      .bind(endOldDate, now, id, existing.version, splitDate, dateMapJson),
    rawDb
      .prepare(
        `INSERT INTO events (
           id, family_id, unit_id, title, category_id, description,
           start_at, end_at, all_day, timezone,
           online_only, venue, street, town, state, online_link,
           contact_name, contact_phone, flyer_key,
           recurrence_json, series_end_date, prev_event_id,
           status, reminders_json, notify_members, notified_at,
           reg_enabled, reg_eligibility, reg_capacity, reg_opens_at, reg_closes_at,
           reg_series_opens_days, reg_fee_kobo, reg_hold_hours,
           reg_group_enabled, reg_group_max_size,
           bank_name, bank_account_name, bank_account_number,
           version, created_by, created_at, updated_at
         )
         SELECT
           ?, ?, ?, ?, ?, ?,
           ?, ?, ?, 'Africa/Lagos',
           ?, ?, ?, ?, ?, ?,
           ?, ?, ?,
           ?, ?, ?,
           'published', ?, 0, ?,
           ?, ?, ?, ?, ?,
           ?, ?, ?,
           ?, ?,
           ?, ?, ?,
           1, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM events
           WHERE id = ? AND version = ? AND updated_at = ? AND series_end_date = ? AND status = 'published'
         )`,
      )
      .bind(
        newEventId,
        existing.familyId,
        existing.unitId,
        input.title,
        input.categoryId,
        input.description,
        input.startAt,
        input.endAt,
        input.allDay ? 1 : 0,
        input.onlineOnly ? 1 : 0,
        input.onlineOnly ? '' : input.venue,
        input.onlineOnly ? '' : input.street,
        input.onlineOnly ? '' : input.town,
        input.state,
        input.onlineLink,
        input.contactName,
        contactPhone,
        input.flyerKey,
        effectiveRecurrenceJson,
        newSeriesEndDate,
        id,
        JSON.stringify(input.reminders),
        existing.notifiedAt,
        input.registration.enabled ? 1 : 0,
        input.registration.eligibility,
        input.registration.capacity,
        input.registration.opensAt,
        input.registration.closesAt,
        input.registration.seriesOpensDaysBefore,
        feeKobo,
        feeKobo > 0 ? input.registration.holdHours : null,
        input.registration.groupEnabled ? 1 : 0,
        input.registration.groupMaxSize,
        input.bank?.bankName ?? null,
        input.bank?.accountName ?? null,
        input.bank?.accountNumber ?? null,
        user.id,
        now,
        now,
        id,
        nextVersion,
        now,
        endOldDate,
      ),
    rawDb
      .prepare(
        `UPDATE submissions
         SET event_id = ?,
             occurrence_key = json_extract(?, '$."' || substr(occurrence_key, 1, 10) || '"'),
             updated_at = ?
         WHERE event_id = ?
           AND substr(occurrence_key, 1, 10) >= ?
           AND substr(occurrence_key, 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
           AND json_extract(?, '$."' || substr(occurrence_key, 1, 10) || '"') IS NOT NULL
           AND EXISTS (SELECT 1 FROM events WHERE id = ?)`,
      )
      .bind(newEventId, dateMapJson, now, id, splitDate, dateMapJson, newEventId),
    rawDb
      .prepare(
        `INSERT INTO exceptions (
           event_id, occurrence_key, cancelled, reason, start_at, end_at, all_day,
           venue, town, street, state, online_only, online_link, title, description,
           created_at, updated_at
         )
         SELECT
           ?,
           json_extract(?, '$."' || substr(occurrence_key, 1, 10) || '"'),
           cancelled, reason, start_at, end_at, all_day,
           venue, town, street, state, online_only, online_link, title, description,
           created_at, ?
         FROM exceptions
         WHERE event_id = ?
           AND substr(occurrence_key, 1, 10) >= ?
           AND substr(occurrence_key, 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
           AND json_extract(?, '$."' || substr(occurrence_key, 1, 10) || '"') IS NOT NULL
           AND EXISTS (SELECT 1 FROM events WHERE id = ?)`,
      )
      .bind(newEventId, dateMapJson, now, id, splitDate, dateMapJson, newEventId),
    rawDb
      .prepare(
        `DELETE FROM exceptions
         WHERE event_id = ?
           AND substr(occurrence_key, 1, 10) >= ?
           AND substr(occurrence_key, 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
           AND json_extract(?, '$."' || substr(occurrence_key, 1, 10) || '"') IS NOT NULL
           AND EXISTS (SELECT 1 FROM events WHERE id = ?)`,
      )
      .bind(id, splitDate, dateMapJson, newEventId),
  ];

  if (rawBody.clashOverride) {
    batchStmts.push(
      rawDb
        .prepare(
          `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
           SELECT ?, ?, ?, 'clash_override', 'event', ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM events WHERE id = ?)`,
        )
        .bind(
          randomId('aud'),
          user.id,
          user.email,
          newEventId,
          `Split series from ${splitDate} with clash warning acknowledged`,
          now,
          newEventId,
        ),
    );
  }

  if (dateOrVenueChanged) {
    batchStmts.push(
      ...buildEventScheduleChangedStatements(rawDb, {
        eventId: newEventId,
        fam,
        isSeries: true,
        title: input.title,
        startAt: input.startAt,
        allDay: input.allDay,
        venue: input.onlineOnly ? 'Online' : input.venue,
        origin: c.get('origin'),
        now,
        scheduleNote: describeRule(effectiveRecurrence, input.startAt),
        cutoffOccurrenceKey,
        requireEventExists: true,
      }),
    );
  }

  batchStmts.push(
    ...buildEventBankChangedStatementsIfChanged(rawDb, {
      existing,
      nextBank: input.bank,
      actor: user,
      unit,
      eventId: newEventId,
      title: input.title,
      now,
      requireEventExists: true,
    }),
  );

  const [truncateResult] = await rawDb.batch(batchStmts);
  if (!truncateResult?.meta?.changes || truncateResult.meta.changes === 0) {
    return jsonError(
      c,
      409,
      'STALE_VERSION',
      'This series was changed by someone else. Reload and try again.',
    );
  }

  c.executionCtx.waitUntil(
    (async () => {
      await notifyOverlapLeaders(rawDb, db, allUnits, candidatePub);
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );
  return c.json({ ok: true, newEventId });
});