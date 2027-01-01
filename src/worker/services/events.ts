import { and, eq, inArray, sql } from 'drizzle-orm';
import { DEFAULT_REMINDERS } from '../../shared/constants';
import { lagosLocalToUtcMs } from '../../shared/format';
import { expand } from '../../shared/recurrence';
import type {
  AvailabilityInfo,
  EventException,
  EventStatus,
  ManagedEvent,
  PublicEvent,
  RecurrenceRule,
  ReminderOffset,
} from '../../shared/types';
import { chunkArray, type AppDb } from '../db';
import { attendees, events, eventFamilies, exceptions, submissions } from '../db/schema';

export type EventRow = typeof events.$inferSelect;
export type ExceptionRow = typeof exceptions.$inferSelect;
export type FamilyRow = typeof eventFamilies.$inferSelect;

export function parseRecurrence(raw: string | null): RecurrenceRule | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RecurrenceRule;
  } catch {
    return null;
  }
}

export function parseReminders(raw: string | null): ReminderOffset[] {
  if (!raw) return [...DEFAULT_REMINDERS];
  try {
    const parsed = JSON.parse(raw) as ReminderOffset[];
    return Array.isArray(parsed) ? parsed : [...DEFAULT_REMINDERS];
  } catch {
    return [...DEFAULT_REMINDERS];
  }
}

function parseEventStatus(raw: string | null): EventStatus | null {
  if (raw === 'draft' || raw === 'published' || raw === 'cancelled' || raw === 'hidden') {
    return raw;
  }
  return null;
}

export function mapExceptionRow(r: ExceptionRow): EventException {
  return {
    eventId: r.eventId,
    occurrenceKey: r.occurrenceKey,
    cancelled: r.cancelled,
    reason: r.reason,
    startAt: r.startAt,
    endAt: r.endAt,
    allDay: r.allDay,
    venue: r.venue,
    town: r.town,
    street: r.street,
    state: r.state,
    onlineOnly: r.onlineOnly,
    onlineLink: r.onlineLink,
    title: r.title,
    description: r.description,
  };
}

export function mapPublicEvent(
  ev: EventRow,
  fam: FamilyRow,
  excRows: ReadonlyArray<ExceptionRow>,
): PublicEvent {
  return {
    id: ev.id,
    familyId: ev.familyId,
    code: fam.code,
    slug: fam.slug,
    unitId: ev.unitId,
    title: ev.title,
    categoryId: ev.categoryId,
    description: ev.description,
    startAt: ev.startAt,
    endAt: ev.endAt,
    allDay: ev.allDay,
    timezone: ev.timezone,
    onlineOnly: ev.onlineOnly,
    venue: ev.venue,
    street: ev.street,
    town: ev.town,
    state: ev.state,
    onlineLink: ev.onlineLink,
    contactName: ev.contactName,
    contactPhone: ev.contactPhone,
    flyerKey: ev.flyerKey,
    recurrence: parseRecurrence(ev.recurrenceJson),
    seriesEndDate: ev.seriesEndDate,
    prevEventId: ev.prevEventId,
    status: ev.status as PublicEvent['status'],
    hiddenReason: ev.hiddenReason,
    cancelledReason: ev.cancelledReason,
    reminders: parseReminders(ev.remindersJson),
    registration: {
      enabled: ev.regEnabled,
      eligibility: ev.regEligibility as PublicEvent['registration']['eligibility'],
      capacity: ev.regCapacity,
      opensAt: ev.regOpensAt,
      closesAt: ev.regClosesAt,
      seriesOpensDaysBefore: ev.regSeriesOpensDays,
      feeKobo: ev.regFeeKobo,
      holdHours: ev.regHoldHours,
      groupEnabled: ev.regGroupEnabled,
      groupMaxSize: ev.regGroupMaxSize,
    },
    exceptions: excRows.map(mapExceptionRow),
    version: ev.version,
    updatedAt: ev.updatedAt,
  };
}

export function mapManagedEvent(
  ev: EventRow,
  fam: FamilyRow,
  excRows: ReadonlyArray<ExceptionRow>,
): ManagedEvent {
  const pub = mapPublicEvent(ev, fam, excRows);
  return {
    ...pub,
    preHideStatus: parseEventStatus(ev.preHideStatus),
    bank:
      ev.bankName && ev.bankAccountName && ev.bankAccountNumber
        ? {
            bankName: ev.bankName,
            accountName: ev.bankAccountName,
            accountNumber: ev.bankAccountNumber,
          }
        : null,
    notifyMembers: ev.notifyMembers,
    notifiedAt: ev.notifiedAt,
    createdAt: ev.createdAt,
  };
}

export async function loadEventsWithFamiliesAndExceptions(
  db: AppDb,
  eventRows: ReadonlyArray<EventRow>,
): Promise<Map<string, { fam: FamilyRow; excs: ExceptionRow[] }>> {
  const out = new Map<string, { fam: FamilyRow; excs: ExceptionRow[] }>();
  if (eventRows.length === 0) return out;

  const familyIds = Array.from(new Set(eventRows.map((e) => e.familyId)));
  const eventIds = Array.from(new Set(eventRows.map((e) => e.id)));

  const famMap = new Map<string, FamilyRow>();
  for (const chunk of chunkArray(familyIds)) {
    const famRows = await db
      .select()
      .from(eventFamilies)
      .where(inArray(eventFamilies.id, chunk));
    for (const f of famRows) famMap.set(f.id, f);
  }

  const excMap = new Map<string, ExceptionRow[]>();
  for (const chunk of chunkArray(eventIds)) {
    const excRows = await db
      .select()
      .from(exceptions)
      .where(inArray(exceptions.eventId, chunk));
    for (const ex of excRows) {
      const list = excMap.get(ex.eventId) ?? [];
      list.push(ex);
      excMap.set(ex.eventId, list);
    }
  }

  for (const ev of eventRows) {
    const fam = famMap.get(ev.familyId);
    if (!fam) continue;
    out.set(ev.id, { fam, excs: excMap.get(ev.id) ?? [] });
  }
  return out;
}

export interface ResolvedOccurrenceView {
  title: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  venue: string;
  town: string;
  cancelled: boolean;
}

/**
 * Computes payment hold expiry for an unpaid submission.
 * Caps at the later of occurrence start and configured registration close time
 * (never exceeding occurrence end) so mid-event registrations do not expire on creation.
 * Returns null when holdHours is disabled/null or no future deadline remains.
 */
export function computeHoldExpiry(params: {
  now: number;
  holdHours: number | null;
  occStart: number;
  occEnd: number;
  closesAt: number | null;
}): number | null {
  const { now, holdHours, occStart, occEnd, closesAt } = params;
  if (!holdHours || holdHours <= 0) return null;
  const effectiveCap = Math.min(occEnd, Math.max(occStart, closesAt ?? occStart));
  if (effectiveCap <= now) return null;
  return Math.min(effectiveCap, now + holdHours * 60 * 60 * 1000);
}

/**
 * Resolves the effective title, dates, venue, and cancelled flag for a submission's
 * specific occurrence key, applying series recurrence start and any exception row.
 */
export function resolveOccurrenceSnapshot(
  ev: Pick<
    EventRow,
    'title' | 'startAt' | 'endAt' | 'allDay' | 'venue' | 'town' | 'onlineOnly' | 'recurrenceJson' | 'status'
  >,
  exc: Pick<
    ExceptionRow,
    'cancelled' | 'startAt' | 'endAt' | 'allDay' | 'venue' | 'town' | 'onlineOnly' | 'title'
  > | null | undefined,
  occKey: string,
): ResolvedOccurrenceView {
  let baseStart = ev.startAt;
  let baseEnd = ev.endAt;
  const durationMs = Math.max(60 * 1000, ev.endAt - ev.startAt);

  if (ev.recurrenceJson && occKey !== 'single') {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(occKey);
    if (m) {
      baseStart = lagosLocalToUtcMs(
        Number(m[1]),
        Number(m[2]),
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
      );
      baseEnd = baseStart + durationMs;
    }
  }

  const startAt = exc?.startAt ?? baseStart;
  const endAt = exc?.endAt ?? (exc?.startAt !== null && exc?.startAt !== undefined ? exc.startAt + durationMs : baseEnd);
  const allDay = exc?.allDay ?? ev.allDay;
  const onlineOnly = exc?.onlineOnly ?? ev.onlineOnly;
  const venue = onlineOnly ? 'Online' : (exc?.venue ?? ev.venue);
  const town = onlineOnly ? '' : (exc?.town ?? ev.town);
  const title = exc?.title ?? ev.title;
  const cancelled = ev.status === 'cancelled' || Boolean(exc?.cancelled);

  return { title, startAt, endAt, allDay, venue, town, cancelled };
}

export async function getAvailability(
  db: AppDb,
  ev: PublicEvent,
  occKey: string,
  bank: ManagedEvent['bank'],
  nowMs: number = Date.now(),
): Promise<AvailabilityInfo> {
  const row = await db
    .select({ count: sql<number>`count(*)` })
    .from(attendees)
    .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
    .where(
      and(
        eq(submissions.eventId, ev.id),
        eq(submissions.occurrenceKey, occKey),
        sql`${attendees.cancelledAt} IS NULL`,
        sql`(${submissions.status} IN ('confirmed', 'proof_submitted') OR (${submissions.status} = 'pending_payment' AND (${submissions.holdExpiresAt} IS NULL OR ${submissions.holdExpiresAt} > ${nowMs})))`,
      ),
    )
    .get();

  const taken = Number(row?.count ?? 0);
  const capacity = ev.registration.capacity;
  const placesLeft = capacity === null ? null : Math.max(0, capacity - taken);

  let occStart = ev.startAt;
  let occEnd = ev.endAt;
  let occCancelled = ev.status === 'cancelled';

  if (ev.recurrence && occKey !== 'single') {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(occKey);
    if (match) {
      const approx = Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        0,
        0,
      );
      const occs = expand(ev, ev.exceptions, approx - 2 * 86400000, approx + 3 * 86400000);
      const found = occs.find((o) => o.occurrenceKey === occKey);
      if (found) {
        occStart = found.startAt;
        occEnd = found.endAt;
        occCancelled = found.cancelled;
      }
    }
  } else {
    const singleExc = ev.exceptions.find((e) => e.occurrenceKey === 'single');
    if (singleExc) {
      if (singleExc.startAt !== null) occStart = singleExc.startAt;
      if (singleExc.endAt !== null) occEnd = singleExc.endAt;
      if (singleExc.cancelled) occCancelled = true;
    }
  }

  const opensAt = ev.recurrence
    ? occStart - ev.registration.seriesOpensDaysBefore * 24 * 60 * 60 * 1000
    : ev.registration.opensAt;
  const closesAt = ev.recurrence ? occStart : (ev.registration.closesAt ?? occStart);

  let isOpen = ev.registration.enabled;
  let closedReason: string | null = null;

  if (!ev.registration.enabled) {
    isOpen = false;
    closedReason = 'Registration is not enabled for this event.';
  } else if (ev.status === 'hidden') {
    isOpen = false;
    closedReason = 'This event is currently hidden.';
  } else if (occCancelled) {
    isOpen = false;
    closedReason = 'This event has been cancelled.';
  } else if (ev.status !== 'published') {
    isOpen = false;
    closedReason = 'This event is not open for registration.';
  } else if (opensAt !== null && nowMs < opensAt) {
    isOpen = false;
    closedReason = 'Registration has not opened yet.';
  } else if (nowMs > closesAt || nowMs > occEnd) {
    isOpen = false;
    closedReason = 'Registration has closed.';
  } else if (placesLeft !== null && placesLeft <= 0) {
    isOpen = false;
    closedReason = 'This event is full.';
  }

  return {
    eventId: ev.id,
    occurrenceKey: occKey,
    capacity,
    taken,
    placesLeft,
    isOpen,
    opensAt,
    closesAt,
    closedReason,
    bank: isOpen && ev.registration.feeKobo > 0 ? bank : null,
  };
}