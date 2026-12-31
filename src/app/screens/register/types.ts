import { expand } from '@shared/recurrence';
import type {
  AgeGroup,
  BankAccount,
  EventOccurrence,
  Gender,
  PublicEvent,
  RegistrationStatus,
  TicketSummary,
  Unit,
} from '@shared/types';

export type RegistrationMode = 'self' | 'guest' | 'group';

export interface AttendeeDraft {
  name: string;
  gender: Gender;
  ageGroup: AgeGroup;
  under18: boolean;
  phone: string;
  guardianName: string;
  guardianPhone: string;
  guardianConsent: boolean;
}

export interface RegResult {
  submissionId: string;
  paymentRef: string;
  status: RegistrationStatus;
  totalDueKobo: number;
  holdExpiresAt: number | null;
  manageToken: string;
  proofToken: string;
  bank: BankAccount | null;
  tickets: Array<{ attendeeId: string; number: string; name: string; viewToken: string }>;
}

export interface OccurrenceDisplay {
  unitName: string;
  title: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  venue: string;
  town: string;
}

export function emptyAttendee(prefill?: Partial<AttendeeDraft>): AttendeeDraft {
  return {
    name: prefill?.name ?? '',
    gender: prefill?.gender ?? 'male',
    ageGroup: prefill?.ageGroup ?? 'young_adult',
    under18: prefill?.under18 ?? false,
    phone: prefill?.phone ?? '',
    guardianName: prefill?.guardianName ?? '',
    guardianPhone: prefill?.guardianPhone ?? '',
    guardianConsent: prefill?.guardianConsent ?? false,
  };
}

export function needsUnder18Ask(ageGroup: AgeGroup): boolean {
  return ageGroup === 'ambassador' || ageGroup === 'other';
}

export function isEffectiveUnder18(a: AttendeeDraft): boolean {
  if (a.ageGroup === 'adventurer' || a.ageGroup === 'pathfinder') return true;
  if (a.ageGroup === 'young_adult') return false;
  return a.under18;
}

export function resolveSelectedOccurrence(
  event: PublicEvent | null,
  occParam: string,
): EventOccurrence | null {
  if (!event) return null;
  if (!event.recurrence) {
    const list = expand(event, event.exceptions, event.startAt - 86400000, event.endAt + 86400000);
    return list[0] ?? null;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T/.exec(occParam);
  if (m) {
    const approx = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0);
    const list = expand(event, event.exceptions, approx - 2 * 86400000, approx + 3 * 86400000);
    const hit = list.find((o) => o.occurrenceKey === occParam);
    if (hit) return hit;
  }
  const list = expand(event, event.exceptions, Date.now() - 86400000, Date.now() + 185 * 86400000);
  return list[0] ?? null;
}

export function getOccurrenceDisplay(
  event: PublicEvent,
  selectedOccurrence: EventOccurrence | null,
  units: ReadonlyArray<Unit>,
): OccurrenceDisplay {
  return {
    unitName: units.find((u) => u.id === event.unitId)?.name ?? '',
    title: selectedOccurrence?.title ?? event.title,
    startAt: selectedOccurrence?.startAt ?? event.startAt,
    endAt: selectedOccurrence?.endAt ?? event.endAt,
    allDay: selectedOccurrence?.allDay ?? event.allDay,
    venue: (selectedOccurrence?.onlineOnly ?? event.onlineOnly)
      ? 'Online'
      : (selectedOccurrence?.venue ?? event.venue),
    town: selectedOccurrence?.town ?? event.town,
  };
}

export function buildTicketSummaries(params: {
  event: PublicEvent;
  occ: OccurrenceDisplay;
  occParam: string;
  attendees: ReadonlyArray<AttendeeDraft>;
  mode: RegistrationMode;
  result: RegResult;
  includeLocalMeta?: boolean;
}): TicketSummary[] {
  const { event, occ, occParam, attendees, mode, result, includeLocalMeta = false } = params;
  const now = Date.now();
  return result.tickets.map((t, idx) => {
    const draftAtt = attendees[idx];
    const base: TicketSummary = {
      submissionId: result.submissionId,
      attendeeId: t.attendeeId,
      number: t.number,
      paymentRef: result.paymentRef,
      isGroup: mode === 'group',
      eventId: event.id,
      familyId: event.familyId,
      code: event.code,
      slug: event.slug,
      eventTitle: occ.title,
      eventStatus: event.status,
      occurrenceKey: event.recurrence ? occParam : 'single',
      startAt: occ.startAt,
      endAt: occ.endAt,
      allDay: occ.allDay,
      venue: occ.venue,
      town: occ.town,
      unitName: occ.unitName,
      attendeeName: t.name,
      gender: draftAtt?.gender ?? 'male',
      ageGroup: draftAtt?.ageGroup ?? 'young_adult',
      status: result.status,
      attendeeCancelledAt: null,
      feeKobo: event.registration.feeKobo,
      totalDueKobo: result.totalDueKobo,
      holdExpiresAt: result.holdExpiresAt,
      viewToken: t.viewToken,
      manageToken: result.manageToken,
      lastCheckedAt: now,
    };
    if (includeLocalMeta) {
      return { ...base, proofToken: result.proofToken, isGuest: mode === 'guest' };
    }
    return base;
  });
}