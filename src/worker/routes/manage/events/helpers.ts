import type * as v from 'valibot';
import { MAX_EVENT_DURATION_DAYS } from '../../../../shared/constants';
import {
  formatLagosDateKey,
  isValidHttpUrl,
  normalizeNigerianPhone,
} from '../../../../shared/format';
import type { eventExceptionWriteSchema } from '../../../../shared/schemas';
import { eventFamilies, type events } from '../../../db/schema';
import { writeAudit } from '../../../services/audit';
import { randomCode } from '../../../services/crypto';
import { mapPublicEvent } from '../../../services/events';
import { validateRegistrationWindow, type AppDb, type EventWriteInput } from '../shared';

type EventRow = typeof events.$inferSelect;
type FamilyRow = typeof eventFamilies.$inferSelect;
type ExceptionInput = v.InferOutput<typeof eventExceptionWriteSchema>;

export function validateNewEventDomain(
  input: EventWriteInput,
): { ok: true; contactPhone: string; feeKobo: number } | { ok: false; message: string } {
  if (input.endAt <= input.startAt) {
    return { ok: false, message: 'End time must be after start time.' };
  }
  if (input.endAt - input.startAt > MAX_EVENT_DURATION_DAYS * 86400000) {
    return { ok: false, message: 'An event cannot last more than 31 days.' };
  }
  if (input.onlineOnly && (!input.onlineLink || !isValidHttpUrl(input.onlineLink))) {
    return { ok: false, message: 'Online-only events need an https link.' };
  }
  if (!input.onlineOnly && (!input.venue || !input.town)) {
    return { ok: false, message: 'Enter venue and town, or tick Online only.' };
  }
  if (input.recurrence && input.timezone !== 'Africa/Lagos') {
    return { ok: false, message: 'Recurring series use Africa/Lagos time only.' };
  }
  const contactPhone = normalizeNigerianPhone(input.contactPhone);
  if (!contactPhone) {
    return { ok: false, message: 'Enter a valid contact phone number.' };
  }
  const regWindowErr = validateRegistrationWindow(input);
  if (regWindowErr) {
    return { ok: false, message: regWindowErr };
  }
  const feeKobo = input.registration.feeNaira * 100;
  if (input.registration.enabled && feeKobo > 0 && !input.bank) {
    return { ok: false, message: 'Add bank account details for a paid event.' };
  }
  return { ok: true, contactPhone, feeKobo };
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