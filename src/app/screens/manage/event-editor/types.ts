import {
  APP_TIMEZONE,
  DEFAULT_GROUP_SIZE,
  DEFAULT_HOLD_HOURS,
  DEFAULT_REMINDERS,
  DEFAULT_SERIES_OPENS_DAYS,
} from '@shared/constants';
import {
  formatLocalDateTimeInput,
  lagosLocalToUtcMs,
  parseLocalDateTimeInput,
  toZoneDate,
} from '@shared/format';
import type {
  BankAccount,
  EventOccurrence,
  ManagedEvent,
  PublicEvent,
  RecurrenceFrequency,
  RecurrenceRule,
  ReminderOffset,
} from '@shared/types';

export interface UnitOption {
  id: string;
  name: string;
  level: string;
  bank: BankAccount | null;
}

export const ONE_OFF_TIMEZONES = [
  'Africa/Lagos',
  'UTC',
  'Africa/Accra',
  'Africa/Johannesburg',
  'Africa/Nairobi',
  'Europe/London',
  'America/New_York',
] as const;

export const FIELD_ERROR_FOCUS_MAP: Record<string, string> = {
  title: 'ev-title',
  startAt: 'ev-start',
  endAt: 'ev-end',
  venue: 'ev-venue',
  town: 'ev-town',
  onlineLink: 'ev-link',
  contactName: 'ev-cname',
  contactPhone: 'ev-cphone',
  'bank.bankName': 'ev-bname',
  'bank.accountName': 'ev-baname',
  'bank.accountNumber': 'ev-banum',
};

export type SeriesEditScope = 'whole' | 'single' | 'following';

export interface EventFormState {
  // Core fields
  unitId: string;
  title: string;
  categoryId: string;
  description: string;
  startInput: string;
  endInput: string;
  timezone: string;
  allDay: boolean;
  onlineOnly: boolean;
  venue: string;
  street: string;
  town: string;
  state: string;
  onlineLink: string;
  contactName: string;
  contactPhone: string;
  flyerKey: string | null;

  // Recurrence
  repeats: boolean;
  freq: RecurrenceFrequency;
  interval: number;
  weekdays: number[];
  dayOfMonth: number;
  nth: 1 | 2 | 3 | 4 | -1;
  monthlyWeekday: number;
  endMode: RecurrenceRule['endMode'];
  untilDate: string;
  count: number;

  // Reminders & notify
  reminders: ReminderOffset[];
  notifyMembers: boolean;

  // Registration & bank
  regEnabled: boolean;
  eligibility: 'public' | 'members' | 'leaders';
  capacity: string;
  regOpensInput: string;
  regClosesInput: string;
  feeNaira: string;
  holdHours: string;
  groupEnabled: boolean;
  groupMaxSize: string;
  seriesOpensDays: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
}

export type UpdateForm = (patch: Partial<EventFormState>) => void;

function getDefaultEventTimes(nowMs: number = Date.now()): {
  startInput: string;
  endInput: string;
} {
  const today = toZoneDate(nowMs, APP_TIMEZONE);
  const daysUntilSat = (6 - today.getDay() + 7) % 7;
  const targetUtc = new Date(
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + daysUntilSat),
  );
  let startAt = lagosLocalToUtcMs(
    targetUtc.getUTCFullYear(),
    targetUtc.getUTCMonth() + 1,
    targetUtc.getUTCDate(),
    16,
    0,
  );
  if (startAt <= nowMs) {
    const nextWeekUtc = new Date(targetUtc.getTime() + 7 * 24 * 60 * 60 * 1000);
    startAt = lagosLocalToUtcMs(
      nextWeekUtc.getUTCFullYear(),
      nextWeekUtc.getUTCMonth() + 1,
      nextWeekUtc.getUTCDate(),
      16,
      0,
    );
  }
  return {
    startInput: formatLocalDateTimeInput(startAt),
    endInput: formatLocalDateTimeInput(startAt + 2 * 60 * 60 * 1000),
  };
}

export function createInitialFormState(nowMs: number = Date.now()): EventFormState {
  const { startInput, endInput } = getDefaultEventTimes(nowMs);
  return {
    unitId: '',
    title: '',
    categoryId: 'cat-ay-programme',
    description: '',
    startInput,
    endInput,
    timezone: 'Africa/Lagos',
    allDay: false,
    onlineOnly: false,
    venue: '',
    street: '',
    town: '',
    state: 'FCT',
    onlineLink: '',
    contactName: '',
    contactPhone: '',
    flyerKey: null,

    repeats: false,
    freq: 'weekly',
    interval: 1,
    weekdays: [6],
    dayOfMonth: 1,
    nth: 1,
    monthlyWeekday: 6,
    endMode: 'never',
    untilDate: '',
    count: 12,

    reminders: [...DEFAULT_REMINDERS],
    notifyMembers: true,

    regEnabled: false,
    eligibility: 'public',
    capacity: '',
    regOpensInput: '',
    regClosesInput: '',
    feeNaira: '0',
    holdHours: String(DEFAULT_HOLD_HOURS),
    groupEnabled: true,
    groupMaxSize: String(DEFAULT_GROUP_SIZE),
    seriesOpensDays: String(DEFAULT_SERIES_OPENS_DAYS),
    bankName: '',
    accountName: '',
    accountNumber: '',
  };
}

export function managedEventToFormState(ev: ManagedEvent): EventFormState {
  return {
    unitId: ev.unitId,
    title: ev.title,
    categoryId: ev.categoryId,
    description: ev.description,
    startInput: formatLocalDateTimeInput(ev.startAt),
    endInput: formatLocalDateTimeInput(ev.endAt),
    timezone: ev.timezone || 'Africa/Lagos',
    allDay: ev.allDay,
    onlineOnly: ev.onlineOnly,
    venue: ev.venue,
    street: ev.street,
    town: ev.town,
    state: ev.state,
    onlineLink: ev.onlineLink,
    contactName: ev.contactName,
    contactPhone: ev.contactPhone,
    flyerKey: ev.flyerKey,

    repeats: ev.recurrence !== null,
    freq: ev.recurrence?.freq ?? 'weekly',
    interval: ev.recurrence?.interval ?? 1,
    weekdays: ev.recurrence?.weekdays ?? [6],
    dayOfMonth: ev.recurrence?.dayOfMonth ?? 1,
    nth: ev.recurrence?.nth ?? 1,
    monthlyWeekday: ev.recurrence?.weekday ?? 6,
    endMode: ev.recurrence?.endMode ?? 'never',
    untilDate: ev.recurrence?.untilDate ?? '',
    count: ev.recurrence?.count ?? 12,

    reminders: ev.reminders,
    notifyMembers: ev.notifyMembers,

    regEnabled: ev.registration.enabled,
    eligibility: ev.registration.eligibility,
    capacity: ev.registration.capacity ? String(ev.registration.capacity) : '',
    regOpensInput: ev.registration.opensAt ? formatLocalDateTimeInput(ev.registration.opensAt) : '',
    regClosesInput: ev.registration.closesAt
      ? formatLocalDateTimeInput(ev.registration.closesAt)
      : '',
    feeNaira: String(Math.round(ev.registration.feeKobo / 100)),
    holdHours: ev.registration.holdHours ? String(ev.registration.holdHours) : '',
    groupEnabled: ev.registration.groupEnabled,
    groupMaxSize: String(ev.registration.groupMaxSize),
    seriesOpensDays: String(ev.registration.seriesOpensDaysBefore),
    bankName: ev.bank?.bankName ?? '',
    accountName: ev.bank?.accountName ?? '',
    accountNumber: ev.bank?.accountNumber ?? '',
  };
}

export function computeSeriesScopePatch(
  nextScope: SeriesEditScope,
  occKey: string,
  baseEvent: ManagedEvent,
  occs: ReadonlyArray<EventOccurrence>,
): Partial<EventFormState> {
  if (nextScope === 'whole') {
    return {
      startInput: formatLocalDateTimeInput(baseEvent.startAt),
      endInput: formatLocalDateTimeInput(baseEvent.endAt),
      allDay: baseEvent.allDay,
      title: baseEvent.title,
      description: baseEvent.description,
      onlineOnly: baseEvent.onlineOnly,
      venue: baseEvent.venue,
      street: baseEvent.street,
      town: baseEvent.town,
      state: baseEvent.state,
      onlineLink: baseEvent.onlineLink,
    };
  }

  const durationMs = Math.max(60 * 1000, baseEvent.endAt - baseEvent.startAt);
  const matched = occs.find((o) => o.occurrenceKey === occKey);

  if (nextScope === 'single') {
    if (matched) {
      return {
        startInput: formatLocalDateTimeInput(matched.startAt),
        endInput: formatLocalDateTimeInput(matched.endAt),
        allDay: matched.allDay,
        title: matched.title,
        description: matched.description,
        onlineOnly: matched.onlineOnly,
        venue: matched.venue,
        street: matched.street,
        town: matched.town,
        state: matched.state,
        onlineLink: matched.onlineLink,
      };
    }
    const parsedStart = parseLocalDateTimeInput(occKey);
    if (parsedStart !== null) {
      return {
        startInput: formatLocalDateTimeInput(parsedStart),
        endInput: formatLocalDateTimeInput(parsedStart + durationMs),
      };
    }
    return {};
  }

  // 'following': keep base series details and set start/end to the occurrence's scheduled date & time
  // (using occKey rather than a single-date exception override so startAt stays on splitDate)
  const basePatch: Partial<EventFormState> = {
    title: baseEvent.title,
    description: baseEvent.description,
    onlineOnly: baseEvent.onlineOnly,
    venue: baseEvent.venue,
    street: baseEvent.street,
    town: baseEvent.town,
    state: baseEvent.state,
    onlineLink: baseEvent.onlineLink,
    allDay: baseEvent.allDay,
  };

  const parsedStart = parseLocalDateTimeInput(occKey);
  if (parsedStart !== null) {
    return {
      ...basePatch,
      startInput: formatLocalDateTimeInput(parsedStart),
      endInput: formatLocalDateTimeInput(parsedStart + durationMs),
    };
  }
  if (matched) {
    return {
      ...basePatch,
      startInput: formatLocalDateTimeInput(matched.startAt),
      endInput: formatLocalDateTimeInput(matched.endAt),
    };
  }
  return basePatch;
}

export function buildEventPayload(
  form: EventFormState,
  targetStatus: 'draft' | 'published',
  clashOverride: boolean,
  version: number | undefined,
) {
  const startAt = parseLocalDateTimeInput(form.startInput) ?? Date.now();
  const endAt = parseLocalDateTimeInput(form.endInput) ?? startAt + 7200000;
  const maxInterval = form.freq === 'weekly' ? 4 : form.freq === 'daily' ? 30 : 12;

  const recurrence: RecurrenceRule | null = form.repeats
    ? {
        freq: form.freq,
        interval: Math.max(1, Math.min(maxInterval, form.interval)),
        weekdays: form.freq === 'weekly' ? form.weekdays : undefined,
        dayOfMonth:
          form.freq === 'monthly_date' ? Math.max(1, Math.min(31, form.dayOfMonth)) : undefined,
        nth: form.freq === 'monthly_nth' ? form.nth : undefined,
        weekday: form.freq === 'monthly_nth' ? form.monthlyWeekday : undefined,
        endMode: form.endMode,
        untilDate: form.endMode === 'until_date' && form.untilDate ? form.untilDate : undefined,
        count: form.endMode === 'count' ? form.count : undefined,
      }
    : null;

  const fee = Math.max(0, Math.round(Number(form.feeNaira) || 0));
  const cap = form.capacity.trim() ? Math.max(1, Math.round(Number(form.capacity))) : null;
  const hold =
    fee > 0 && form.holdHours.trim()
      ? Math.max(1, Math.min(168, Math.round(Number(form.holdHours))))
      : null;
  const opensAt = !form.repeats && form.regOpensInput ? parseLocalDateTimeInput(form.regOpensInput) : null;
  const closesAt =
    !form.repeats && form.regClosesInput ? parseLocalDateTimeInput(form.regClosesInput) : null;

  return {
    unitId: form.unitId,
    title: form.title,
    categoryId: form.categoryId,
    description: form.description,
    startAt,
    endAt,
    allDay: form.allDay,
    timezone: form.repeats ? 'Africa/Lagos' : form.timezone,
    onlineOnly: form.onlineOnly,
    venue: form.venue,
    street: form.street,
    town: form.town,
    state: form.state,
    onlineLink: form.onlineLink,
    contactName: form.contactName,
    contactPhone: form.contactPhone,
    flyerKey: form.flyerKey,
    recurrence,
    reminders: form.reminders,
    notifyMembers: form.notifyMembers,
    status: targetStatus,
    registration: {
      enabled: form.regEnabled,
      eligibility: form.eligibility,
      capacity: cap,
      opensAt,
      closesAt,
      seriesOpensDaysBefore: Math.max(1, Math.min(60, Number(form.seriesOpensDays) || 7)),
      feeNaira: fee,
      holdHours: hold,
      groupEnabled: form.groupEnabled,
      groupMaxSize: Math.max(1, Math.min(50, Number(form.groupMaxSize) || 30)),
    },
    bank:
      fee > 0 &&
      (form.bankName.trim() || form.accountName.trim() || form.accountNumber.trim())
        ? {
            bankName: form.bankName,
            accountName: form.accountName,
            accountNumber: form.accountNumber,
          }
        : null,
    clashOverride,
    version,
  };
}

export function buildClashCandidate(
  id: string | undefined,
  payload: ReturnType<typeof buildEventPayload>,
): PublicEvent {
  return {
    id: id && id !== 'new' ? id : 'candidate',
    familyId: 'candidate',
    code: 'AAAAAA',
    slug: 'candidate',
    unitId: payload.unitId,
    title: payload.title,
    categoryId: payload.categoryId,
    description: payload.description,
    startAt: payload.startAt,
    endAt: payload.endAt,
    allDay: payload.allDay,
    timezone: payload.timezone,
    onlineOnly: payload.onlineOnly,
    venue: payload.venue,
    street: payload.street,
    town: payload.town,
    state: payload.state,
    onlineLink: payload.onlineLink,
    contactName: payload.contactName,
    contactPhone: payload.contactPhone,
    flyerKey: payload.flyerKey,
    recurrence: payload.recurrence,
    seriesEndDate: null,
    prevEventId: null,
    status: 'published',
    hiddenReason: null,
    cancelledReason: null,
    reminders: payload.reminders,
    registration: {
      ...payload.registration,
      feeKobo: payload.registration.feeNaira * 100,
    },
    exceptions: [],
    version: 1,
    updatedAt: Date.now(),
  };
}