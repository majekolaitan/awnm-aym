import { APP_TIMEZONE, MAX_EXPAND_DAYS } from './constants';
import { formatLagosDateKey, lagosLocalToUtcMs, parseDateKey, stripAccents, toZoneDate } from './format';
import { getDescendantIds } from './permissions';
import { expand } from './recurrence';
import type { EventOccurrence, PublicEvent, Unit } from './types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type DatePreset = 'any' | 'today' | 'week' | 'month' | 'next_3_months' | 'custom';

export interface DiscoverFilters {
  query: string;
  datePreset: DatePreset;
  customFrom: string; // YYYY-MM-DD
  customTo: string; // YYYY-MM-DD
  states: string[];
  towns: string[];
  areaUnitIds: string[]; // zone or district (includes descendants)
  organiserUnitIds: string[]; // exact unit only
  categoryIds: string[];
  includePast: boolean;
}

export const EMPTY_DISCOVER_FILTERS: DiscoverFilters = {
  query: '',
  datePreset: 'any',
  customFrom: '',
  customTo: '',
  states: [],
  towns: [],
  areaUnitIds: [],
  organiserUnitIds: [],
  categoryIds: [],
  includePast: false,
};

export function resolveDateWindow(
  filters: DiscoverFilters,
  nowMs: number,
): { fromMs: number; toMs: number } {
  const now = toZoneDate(nowMs, APP_TIMEZONE);
  const todayStart = lagosLocalToUtcMs(now.getFullYear(), now.getMonth() + 1, now.getDate(), 0, 0);

  if (filters.datePreset === 'today') {
    return { fromMs: todayStart, toMs: todayStart + MS_PER_DAY };
  }
  if (filters.datePreset === 'week') {
    const startOfWeek = todayStart - now.getDay() * MS_PER_DAY;
    return { fromMs: startOfWeek, toMs: startOfWeek + 7 * MS_PER_DAY };
  }
  if (filters.datePreset === 'month') {
    const startOfMonth = lagosLocalToUtcMs(now.getFullYear(), now.getMonth() + 1, 1, 0, 0);
    const nextMonth = now.getMonth() === 11
      ? lagosLocalToUtcMs(now.getFullYear() + 1, 1, 1, 0, 0)
      : lagosLocalToUtcMs(now.getFullYear(), now.getMonth() + 2, 1, 0, 0);
    return { fromMs: startOfMonth, toMs: nextMonth };
  }
  if (filters.datePreset === 'next_3_months') {
    return { fromMs: todayStart, toMs: todayStart + 92 * MS_PER_DAY };
  }
  if (filters.datePreset === 'custom' && filters.customFrom && filters.customTo) {
    const [fy, fm, fd] = parseDateKey(filters.customFrom);
    const [ty, tm, td] = parseDateKey(filters.customTo);
    const fromMs = lagosLocalToUtcMs(fy, fm, fd, 0, 0);
    const toMs = Math.min(
      lagosLocalToUtcMs(ty, tm, td, 23, 59) + 60 * 1000,
      fromMs + MAX_EXPAND_DAYS * MS_PER_DAY,
    );
    return { fromMs, toMs: Math.max(fromMs + MS_PER_DAY, toMs) };
  }

  // Default discovery window
  return {
    fromMs: filters.includePast ? todayStart - 90 * MS_PER_DAY : nowMs,
    toMs: todayStart + MAX_EXPAND_DAYS * MS_PER_DAY,
  };
}

function matchesTextAndPlace(
  occ: EventOccurrence,
  stateAllowed: Set<string>,
  townAllowed: Set<string>,
  queryNorm: string,
): boolean {
  if (stateAllowed.size > 0 && !stateAllowed.has(occ.state)) return false;
  if (townAllowed.size > 0 && !townAllowed.has(stripAccents(occ.town))) return false;
  if (queryNorm) {
    const haystack = stripAccents(
      `${occ.title} ${occ.description} ${occ.venue} ${occ.town}`,
    );
    if (!haystack.includes(queryNorm)) return false;
  }
  return true;
}

/**
 * Client-side accent-insensitive discovery across all published/cancelled events.
 * Series appear once with their next matching occurrence (or most recent when searching past).
 */
export function searchCatalogue(
  events: ReadonlyArray<PublicEvent>,
  units: ReadonlyArray<Unit>,
  filters: DiscoverFilters,
  nowMs: number,
): EventOccurrence[] {
  const queryNorm =
    filters.query.trim().length >= 2 ? stripAccents(filters.query.trim().slice(0, 40)) : '';

  const areaAllowed = new Set<string>();
  if (filters.areaUnitIds.length > 0) {
    for (const id of filters.areaUnitIds) {
      areaAllowed.add(id);
      for (const d of getDescendantIds(id, units)) {
        areaAllowed.add(d);
      }
    }
  }

  const organiserAllowed = new Set(filters.organiserUnitIds);
  const categoryAllowed = new Set(filters.categoryIds);
  const stateAllowed = new Set(filters.states);
  const townAllowed = new Set(filters.towns.map((t) => stripAccents(t)));

  const candidates = events.filter((ev) => {
    if (ev.status !== 'published' && ev.status !== 'cancelled') return false;
    if (categoryAllowed.size > 0 && !categoryAllowed.has(ev.categoryId)) return false;
    if (organiserAllowed.size > 0 && !organiserAllowed.has(ev.unitId)) return false;
    if (areaAllowed.size > 0 && !areaAllowed.has(ev.unitId)) return false;
    return true;
  });

  // Pick one matching occurrence per event family
  const bestByFamily = new Map<string, EventOccurrence>();

  if (filters.datePreset === 'any' && filters.includePast) {
    const now = toZoneDate(nowMs, APP_TIMEZONE);
    const todayStart = lagosLocalToUtcMs(now.getFullYear(), now.getMonth() + 1, now.getDate(), 0, 0);
    const futureToMs = todayStart + MAX_EXPAND_DAYS * MS_PER_DAY;
    const pastSeriesFromMs = todayStart - 90 * MS_PER_DAY;

    // 1. Future pass across full 186-day window
    for (const ev of candidates) {
      const occs = expand(ev, ev.exceptions, nowMs, futureToMs);
      for (const occ of occs) {
        if (occ.endAt < nowMs) continue;
        if (!matchesTextAndPlace(occ, stateAllowed, townAllowed, queryNorm)) continue;
        const prev = bestByFamily.get(occ.familyId);
        if (!prev || occ.startAt < prev.startAt) {
          bestByFamily.set(occ.familyId, occ);
        }
        break;
      }
    }

    // 2. Past pass only for families without an upcoming match (no 90-day floor for one-off history)
    for (const ev of candidates) {
      if (bestByFamily.has(ev.familyId)) continue;
      let occs: EventOccurrence[];
      if (!ev.recurrence) {
        const singleExc = ev.exceptions.find((e) => e.occurrenceKey === 'single');
        const targetStart = singleExc?.startAt ?? ev.startAt;
        const targetEnd = singleExc?.endAt ?? (singleExc?.startAt !== undefined && singleExc?.startAt !== null ? singleExc.startAt : ev.endAt);
        occs = expand(ev, ev.exceptions, targetStart - MS_PER_DAY, Math.max(targetStart, targetEnd) + MS_PER_DAY);
      } else {
        occs = expand(ev, ev.exceptions, pastSeriesFromMs, nowMs);
      }

      for (let i = occs.length - 1; i >= 0; i--) {
        const occ = occs[i];
        if (!occ) continue;
        if (!matchesTextAndPlace(occ, stateAllowed, townAllowed, queryNorm)) continue;
        const prev = bestByFamily.get(occ.familyId);
        if (!prev || occ.startAt > prev.startAt) {
          bestByFamily.set(occ.familyId, occ);
        }
        break;
      }
    }
  } else {
    const { fromMs, toMs } = resolveDateWindow(filters, nowMs);
    for (const ev of candidates) {
      const occs = expand(ev, ev.exceptions, fromMs, toMs);
      for (const occ of occs) {
        if (!filters.includePast && occ.endAt < nowMs) continue;
        if (!matchesTextAndPlace(occ, stateAllowed, townAllowed, queryNorm)) continue;
        const prev = bestByFamily.get(occ.familyId);
        if (!prev || occ.startAt < prev.startAt) {
          bestByFamily.set(occ.familyId, occ);
        }
        // Since expand() is sorted ascending, first matching occurrence for this segment wins
        break;
      }
    }
  }

  return Array.from(bestByFamily.values()).sort((a, b) => a.startAt - b.startAt);
}

export function getTodayLagosKey(nowMs: number = Date.now()): string {
  return formatLagosDateKey(nowMs);
}
