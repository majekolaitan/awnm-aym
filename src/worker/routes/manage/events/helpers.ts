import { and, eq, sql } from 'drizzle-orm';
import type * as v from 'valibot';
import { MAX_EVENT_DURATION_DAYS } from '../../../../shared/constants';
import {
  formatLagosDateKey,
  isValidHttpUrl,
  lagosLocalToUtcMs,
  normalizeNigerianPhone,
} from '../../../../shared/format';
import { expand } from '../../../../shared/recurrence';
import type { eventExceptionWriteSchema } from '../../../../shared/schemas';
import { eventFamilies, exceptions, storedFiles, submissions, type events } from '../../../db/schema';
import { writeAudit } from '../../../services/audit';
import { randomCode } from '../../../services/crypto';
import { mapPublicEvent } from '../../../services/events';
import { validateRegistrationWindow, type AppDb, type EventWriteInput } from '../shared';

type EventRow = typeof events.$inferSelect;
type FamilyRow = typeof eventFamilies.$inferSelect;
type ExceptionInput = v.InferOutput<typeof eventExceptionWriteSchema>;

const MS_PER_DAY = 86400000;
const MAX_LOOKAHEAD_DAYS = 730;
const OCC_KEY_GLOB = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]';

export function validateEventDomain(
  input: EventWriteInput,
):
  | { ok: true; contactPhone: string; feeKobo: number }
  | { ok: false; message: string; fields?: Record<string, string> } {
  if (input.endAt <= input.startAt) {
    return {
      ok: false,
      message: 'End time must be after start time.',
      fields: { endAt: 'End time must be after start time.' },
    };
  }
  if (input.endAt - input.startAt > MAX_EVENT_DURATION_DAYS * MS_PER_DAY) {
    return {
      ok: false,
      message: 'An event cannot last more than 31 days.',
      fields: { endAt: 'An event cannot last more than 31 days.' },
    };
  }
  if (input.onlineOnly && (!input.onlineLink || !isValidHttpUrl(input.onlineLink))) {
    return {
      ok: false,
      message: 'Online-only events need an https link.',
      fields: { onlineLink: 'Enter a valid https:// link.' },
    };
  }
  if (!input.onlineOnly && input.onlineLink && !isValidHttpUrl(input.onlineLink)) {
    return {
      ok: false,
      message: 'Online link must start with https://.',
      fields: { onlineLink: 'Enter a valid https:// link.' },
    };
  }
  if (!input.onlineOnly && (!input.venue || !input.town)) {
    const fields: Record<string, string> = {};
    if (!input.venue) fields['venue'] = 'Enter a venue.';
    if (!input.town) fields['town'] = 'Enter a town.';
    return {
      ok: false,
      message: 'Enter venue and town, or tick Online only.',
      fields,
    };
  }
  if (input.recurrence && input.timezone !== 'Africa/Lagos') {
    return { ok: false, message: 'Recurring series use Africa/Lagos time only.' };
  }
  const contactPhone = normalizeNigerianPhone(input.contactPhone);
  if (!contactPhone) {
    return {
      ok: false,
      message: 'Enter a valid contact phone number.',
      fields: { contactPhone: 'Enter a valid Nigerian phone number.' },
    };
  }
  const regWindowErr = validateRegistrationWindow(input);
  if (regWindowErr) {
    return { ok: false, message: regWindowErr };
  }
  const feeKobo = input.registration.feeNaira * 100;
  if (input.registration.enabled && feeKobo > 0 && !input.bank) {
    return {
      ok: false,
      message: 'Add bank account details for a paid event.',
      fields: {
        'bank.bankName': 'Bank name is required for paid events.',
        'bank.accountName': 'Account name is required for paid events.',
        'bank.accountNumber': '10-digit account number is required for paid events.',
      },
    };
  }
  return { ok: true, contactPhone, feeKobo };
}

export async function validateFlyerKey(
  db: AppDb,
  nextFlyerKey: string | null,
  currentFlyerKey?: string | null,
): Promise<{ ok: true } | { ok: false; message: string; fields: Record<string, string> }> {
  if (nextFlyerKey === null || nextFlyerKey === currentFlyerKey) {
    return { ok: true };
  }
  const stored = await db
    .select({ key: storedFiles.key })
    .from(storedFiles)
    .where(and(eq(storedFiles.key, nextFlyerKey), eq(storedFiles.kind, 'flyer')))
    .get();
  if (!stored) {
    return {
      ok: false,
      message: 'Selected flyer image was not found. Please upload it again.',
      fields: { flyerKey: 'Flyer image not found. Upload it again.' },
    };
  }
  return { ok: true };
}

export async function insertEventFamilyWithRetry(
  db: AppDb,
  familyId: string,
  slug: string,
  now: number,
): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode(6);
    try {
      await db.insert(eventFamilies).values({
        id: familyId,
        code,
        slug,
        createdAt: now,
        updatedAt: now,
      });
      return code;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('UNIQUE constraint failed')) throw err;
    }
  }
  return null;
}

export function auditClashOverride(
  db: AppDb,
  actor: { id: string; email: string },
  eventId: string,
  details: string,
) {
  return writeAudit(db, {
    actorUserId: actor.id,
    actorLabel: actor.email,
    action: 'clash_override',
    targetType: 'event',
    targetId: eventId,
    details,
  });
}

export function parseOccurrenceKeyMs(occKey: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(occKey);
  if (!m) return null;
  return lagosLocalToUtcMs(
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
  );
}

/**
 * Expands a candidate series across chunked 185-day windows starting from `minDateKey`
 * up to the furthest relevant registration/exception date (capped at 2 years ahead).
 */
export function expandOriginalDateToKeyMap(
  candidatePub: ReturnType<typeof mapPublicEvent>,
  minDateKey: string,
  startCursorBaseMs: number,
  keyRows: ReadonlyArray<{ occurrenceKey: string }>,
  existingExcs: ReadonlyArray<typeof exceptions.$inferSelect>,
): Map<string, string> {
  const baseMs = Math.max(startCursorBaseMs, candidatePub.startAt);
  let maxTargetMs = baseMs + 185 * MS_PER_DAY;
  const hardCapMs = baseMs + MAX_LOOKAHEAD_DAYS * MS_PER_DAY;

  const extendMax = (occKey: string) => {
    const dk = occKey.slice(0, 10);
    if (dk < minDateKey) return;
    const parsedMs = Date.parse(`${dk}T00:00:00Z`);
    if (!Number.isNaN(parsedMs) && parsedMs + 7 * MS_PER_DAY > maxTargetMs) {
      maxTargetMs = Math.min(hardCapMs, parsedMs + 7 * MS_PER_DAY);
    }
  };

  for (const r of keyRows) extendMax(r.occurrenceKey);
  for (const ex of existingExcs) extendMax(ex.occurrenceKey);

  const minDateMs = Date.parse(`${minDateKey}T00:00:00Z`);
  let cursor = !Number.isNaN(minDateMs)
    ? Math.max(minDateMs, candidatePub.startAt) - MS_PER_DAY
    : candidatePub.startAt - MS_PER_DAY;

  const newDates = new Map<string, string>();
  while (cursor < maxTargetMs) {
    const windowEnd = Math.min(maxTargetMs, cursor + 185 * MS_PER_DAY);
    const chunk = expand(candidatePub, [], cursor, windowEnd);
    for (const o of chunk) {
      if (o.originalDate >= minDateKey) {
        newDates.set(o.originalDate, o.occurrenceKey);
      }
    }
    cursor = windowEnd;
  }
  return newDates;
}

export type WholeSeriesMigrationPlan =
  | {
      ok: true;
      subKeyMap: Record<string, string>;
      excKeyMap: Record<string, string>;
      remappedLiveCount: number;
    }
  | {
      ok: false;
      conflictDate: string;
      message: string;
    };

/**
 * Checks whether every upcoming live registration on a series maps to an occurrence
 * in the edited schedule. Rejects if any upcoming live date would be removed; otherwise
 * returns maps of changed upcoming `oldOccKey -> newOccKey` for atomic remapping.
 */
export async function planWholeSeriesScheduleMigration(
  db: AppDb,
  params: {
    existing: EventRow;
    fam: FamilyRow;
    candidateStartAt: number;
    candidateEndAt: number;
    candidateAllDay: boolean;
    candidateRecurrenceJson: string;
    now: number;
  },
): Promise<WholeSeriesMigrationPlan> {
  const {
    existing,
    fam,
    candidateStartAt,
    candidateEndAt,
    candidateAllDay,
    candidateRecurrenceJson,
    now,
  } = params;

  const liveKeyRows = await db
    .selectDistinct({ occurrenceKey: submissions.occurrenceKey })
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, existing.id),
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  const allSubKeyRows = await db
    .selectDistinct({ occurrenceKey: submissions.occurrenceKey })
    .from(submissions)
    .where(eq(submissions.eventId, existing.id));

  const oldExcs = await db
    .select()
    .from(exceptions)
    .where(eq(exceptions.eventId, existing.id));

  const upcomingLiveKeys = liveKeyRows.filter((r) => {
    const ms = parseOccurrenceKeyMs(r.occurrenceKey);
    return ms !== null && ms >= now;
  });
  const upcomingSubKeys = allSubKeyRows.filter((r) => {
    const ms = parseOccurrenceKeyMs(r.occurrenceKey);
    return ms !== null && ms >= now;
  });
  const upcomingExcs = oldExcs.filter((ex) => {
    const ms = parseOccurrenceKeyMs(ex.occurrenceKey);
    return ms !== null && ms >= now;
  });

  if (upcomingLiveKeys.length === 0 && upcomingSubKeys.length === 0 && upcomingExcs.length === 0) {
    return { ok: true, subKeyMap: {}, excKeyMap: {}, remappedLiveCount: 0 };
  }

  const todayKey = formatLagosDateKey(now);
  const candidatePub = mapPublicEvent(
    {
      ...existing,
      startAt: candidateStartAt,
      endAt: candidateEndAt,
      allDay: candidateAllDay,
      timezone: 'Africa/Lagos',
      recurrenceJson: candidateRecurrenceJson,
      seriesEndDate: existing.seriesEndDate,
    },
    fam,
    [],
  );

  const newDates = expandOriginalDateToKeyMap(
    candidatePub,
    todayKey,
    now,
    upcomingSubKeys,
    upcomingExcs,
  );

  let remappedLiveCount = 0;
  for (const r of upcomingLiveKeys) {
    const dKey = r.occurrenceKey.slice(0, 10);
    const mapped = newDates.get(dKey);
    if (!mapped) {
      return {
        ok: false,
        conflictDate: dKey,
        message: `Cancel ${dKey} first — it has live registrations and would be removed by this change.`,
      };
    }
    if (mapped !== r.occurrenceKey) {
      remappedLiveCount++;
    }
  }

  const subKeyMap: Record<string, string> = {};
  for (const r of upcomingSubKeys) {
    const dKey = r.occurrenceKey.slice(0, 10);
    const mapped = newDates.get(dKey);
    if (mapped && mapped !== r.occurrenceKey) {
      subKeyMap[r.occurrenceKey] = mapped;
    }
  }

  const excKeyMap: Record<string, string> = {};
  for (const ex of upcomingExcs) {
    const dKey = ex.occurrenceKey.slice(0, 10);
    const mapped = newDates.get(dKey);
    if (mapped && mapped !== ex.occurrenceKey) {
      excKeyMap[ex.occurrenceKey] = mapped;
    }
  }

  return { ok: true, subKeyMap, excKeyMap, remappedLiveCount };
}

export function buildEventUpdateStatement(
  rawDb: D1Database,
  params: {
    id: string;
    expectedVersion: number;
    expectedStatus?: string;
    input: EventWriteInput;
    contactPhone: string;
    feeKobo: number;
    timezone: string;
    status: string;
    notifiedAt: number | null;
    now: number;
  },
): D1PreparedStatement {
  const {
    id,
    expectedVersion,
    expectedStatus,
    input,
    contactPhone,
    feeKobo,
    timezone,
    status,
    notifiedAt,
    now,
  } = params;
  const whereStatusClause = expectedStatus ? ' AND status = ?' : '';
  const whereStatusBinds = expectedStatus ? [expectedStatus] : [];
  return rawDb
    .prepare(
      `UPDATE events
       SET title = ?,
           category_id = ?,
           description = ?,
           start_at = ?,
           end_at = ?,
           all_day = ?,
           timezone = ?,
           online_only = ?,
           venue = ?,
           street = ?,
           town = ?,
           state = ?,
           online_link = ?,
           contact_name = ?,
           contact_phone = ?,
           flyer_key = ?,
           recurrence_json = ?,
           reminders_json = ?,
           status = ?,
           notify_members = ?,
           notified_at = ?,
           reg_enabled = ?,
           reg_eligibility = ?,
           reg_capacity = ?,
           reg_opens_at = ?,
           reg_closes_at = ?,
           reg_series_opens_days = ?,
           reg_fee_kobo = ?,
           reg_hold_hours = ?,
           reg_group_enabled = ?,
           reg_group_max_size = ?,
           bank_name = ?,
           bank_account_name = ?,
           bank_account_number = ?,
           version = version + 1,
           updated_at = ?
       WHERE id = ? AND version = ?${whereStatusClause}`,
    )
    .bind(
      input.title,
      input.categoryId,
      input.description,
      input.startAt,
      input.endAt,
      input.allDay ? 1 : 0,
      timezone,
      input.onlineOnly ? 1 : 0,
      input.onlineOnly ? '' : input.venue,
      input.onlineOnly ? '' : input.street,
      input.onlineOnly ? '' : input.town,
      input.state,
      input.onlineLink,
      input.contactName,
      contactPhone,
      input.flyerKey,
      input.recurrence ? JSON.stringify(input.recurrence) : null,
      JSON.stringify(input.reminders),
      status,
      input.notifyMembers ? 1 : 0,
      notifiedAt,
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
      now,
      id,
      expectedVersion,
      ...whereStatusBinds,
    );
}

export function buildKeyRemapStatements(
  rawDb: D1Database,
  params: {
    eventId: string;
    subKeyMap: Record<string, string>;
    excKeyMap: Record<string, string>;
    updatedAt: number;
    guardVersion: number;
  },
): D1PreparedStatement[] {
  const { eventId, subKeyMap, excKeyMap, updatedAt, guardVersion } = params;
  const stmts: D1PreparedStatement[] = [];

  if (Object.keys(subKeyMap).length > 0) {
    const subJson = JSON.stringify(subKeyMap);
    stmts.push(
      rawDb
        .prepare(
          `UPDATE submissions
           SET occurrence_key = json_extract(?, '$."' || occurrence_key || '"'),
               updated_at = ?
           WHERE event_id = ?
             AND occurrence_key GLOB '${OCC_KEY_GLOB}'
             AND json_extract(?, '$."' || occurrence_key || '"') IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM events
               WHERE id = ? AND version = ? AND updated_at = ?
             )`,
        )
        .bind(subJson, updatedAt, eventId, subJson, eventId, guardVersion, updatedAt),
    );
  }

  if (Object.keys(excKeyMap).length > 0) {
    const excJson = JSON.stringify(excKeyMap);
    stmts.push(
      rawDb
        .prepare(
          `UPDATE exceptions
           SET occurrence_key = json_extract(?, '$."' || occurrence_key || '"'),
               updated_at = ?
           WHERE event_id = ?
             AND occurrence_key GLOB '${OCC_KEY_GLOB}'
             AND json_extract(?, '$."' || occurrence_key || '"') IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM events
               WHERE id = ? AND version = ? AND updated_at = ?
             )`,
        )
        .bind(excJson, updatedAt, eventId, excJson, eventId, guardVersion, updatedAt),
    );
  }

  return stmts;
}

export function buildMovedOccurrence(
  existing: EventRow,
  fam: FamilyRow,
  input: ExceptionInput,
  startAt: number,
) {
  const pubEv = mapPublicEvent(existing, fam, []);
  const movedOcc = {
    eventId: pubEv.id,
    familyId: pubEv.familyId,
    code: pubEv.code,
    slug: pubEv.slug,
    unitId: pubEv.unitId,
    categoryId: pubEv.categoryId,
    occurrenceKey: input.occurrenceKey,
    originalDate: input.occurrenceKey.slice(0, 10),
    date: formatLagosDateKey(startAt),
    startAt,
    endAt: input.endAt ?? startAt + Math.max(60000, existing.endAt - existing.startAt),
    allDay: input.allDay ?? existing.allDay,
    timezone: pubEv.timezone,
    title: input.title ?? pubEv.title,
    description: input.description ?? pubEv.description,
    venue: input.venue ?? pubEv.venue,
    street: input.street ?? pubEv.street,
    town: input.town ?? pubEv.town,
    state: input.state ?? pubEv.state,
    onlineOnly: input.onlineOnly ?? pubEv.onlineOnly,
    onlineLink: input.onlineLink ?? pubEv.onlineLink,
    contactName: pubEv.contactName,
    contactPhone: pubEv.contactPhone,
    flyerKey: pubEv.flyerKey,
    status: pubEv.status,
    cancelled: false,
    cancelledReason: null,
    isSeries: true,
    hasException: true,
    registration: pubEv.registration,
  };
  return { pubEv, movedOcc };
}