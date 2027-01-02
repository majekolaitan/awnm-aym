import {
  APP_TIMEZONE,
  MAX_EXPAND_DAYS,
  MAX_SERIES_COUNT,
  WEEKDAY_FULL,
} from './constants';
import {
  formatLagosDateKey,
  formatLagosOccurrenceKey,
  lagosLocalToUtcMs,
  pad2,
  parseDateKey,
  toZoneDate,
} from './format';
import type { EventException, EventOccurrence, PublicEvent, RecurrenceRule } from './types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysInMonth(year: number, monthOneIdx: number): number {
  return new Date(Date.UTC(year, monthOneIdx, 0)).getUTCDate();
}

function ordinalLabel(n: number): string {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  if (n === 4) return '4th';
  return 'last';
}

export function describeRule(rule: RecurrenceRule | null, startAt: number): string {
  if (!rule) return 'One-off';
  const start = toZoneDate(startAt, APP_TIMEZONE);
  const startWeekday = WEEKDAY_FULL[start.getDay()] ?? 'day';

  let base = '';
  if (rule.freq === 'daily') {
    base = rule.interval === 1 ? 'Every day' : `Every ${rule.interval} days`;
  } else if (rule.freq === 'weekly') {
    const days = (rule.weekdays && rule.weekdays.length > 0 ? [...rule.weekdays] : [start.getDay()]).sort(
      (a, b) => a - b,
    );
    const dayNames = days.map((d) => WEEKDAY_FULL[d] ?? '').filter(Boolean);
    const joined =
      dayNames.length === 1
        ? dayNames[0]
        : `${dayNames.slice(0, -1).join(', ')} and ${dayNames[dayNames.length - 1]}`;
    base = rule.interval === 1 ? `Every ${joined}` : `Every ${rule.interval} weeks on ${joined}`;
  } else if (rule.freq === 'monthly_date') {
    const dom = rule.dayOfMonth ?? start.getDate();
    base =
      rule.interval === 1
        ? `Monthly on day ${dom}`
        : `Every ${rule.interval} months on day ${dom}`;
  } else {
    const nth = rule.nth ?? 1;
    const wd = rule.weekday ?? start.getDay();
    const wdName = WEEKDAY_FULL[wd] ?? startWeekday;
    base =
      rule.interval === 1
        ? `Every ${ordinalLabel(nth)} ${wdName}`
        : `Every ${rule.interval} months on the ${ordinalLabel(nth)} ${wdName}`;
  }

  if (rule.endMode === 'until_date' && rule.untilDate) {
    return `${base}, until ${rule.untilDate}`;
  }
  if (rule.endMode === 'count' && rule.count) {
    return `${base}, ${rule.count} times`;
  }
  return base;
}

function getNthWeekdayOfMonth(
  year: number,
  monthOneIdx: number,
  weekday: number,
  nth: 1 | 2 | 3 | 4 | -1,
): number | null {
  const totalDays = daysInMonth(year, monthOneIdx);
  if (nth === -1) {
    for (let d = totalDays; d >= 1; d--) {
      if (new Date(Date.UTC(year, monthOneIdx - 1, d)).getUTCDay() === weekday) {
        return d;
      }
    }
    return null;
  }

  let hits = 0;
  for (let d = 1; d <= totalDays; d++) {
    if (new Date(Date.UTC(year, monthOneIdx - 1, d)).getUTCDay() === weekday) {
      hits++;
      if (hits === nth) return d;
    }
  }
  return null;
}

function sundayOfWeekUtc(year: number, monthOneIdx: number, day: number): number {
  const dt = Date.UTC(year, monthOneIdx - 1, day);
  const dow = new Date(dt).getUTCDay();
  return dt - dow * MS_PER_DAY;
}

function makeOccurrence(
  event: PublicEvent,
  occurrenceKey: string,
  origStartMs: number,
  origEndMs: number,
  exc: EventException | undefined,
): EventOccurrence {
  const durationMs = Math.max(60 * 1000, origEndMs - origStartMs);
  const startAt = exc?.startAt ?? origStartMs;
  const endAt =
    exc?.endAt ??
    (exc?.startAt !== null && exc?.startAt !== undefined
      ? exc.startAt + durationMs
      : origEndMs);
  const allDay = exc?.allDay ?? event.allDay;
  const cancelled = event.status === 'cancelled' || Boolean(exc?.cancelled);

  return {
    eventId: event.id,
    familyId: event.familyId,
    code: event.code,
    slug: event.slug,
    unitId: event.unitId,
    categoryId: event.categoryId,
    occurrenceKey,
    originalDate: formatLagosDateKey(origStartMs),
    date: formatLagosDateKey(startAt),
    startAt,
    endAt,
    allDay,
    timezone: event.timezone,
    title: exc?.title ?? event.title,
    description: exc?.description ?? event.description,
    venue: exc?.venue ?? event.venue,
    street: exc?.street ?? event.street,
    town: exc?.town ?? event.town,
    state: exc?.state ?? event.state,
    onlineOnly: exc?.onlineOnly ?? event.onlineOnly,
    onlineLink: exc?.onlineLink ?? event.onlineLink,
    contactName: event.contactName,
    contactPhone: event.contactPhone,
    flyerKey: event.flyerKey,
    status: event.status,
    cancelled,
    cancelledReason: exc?.cancelled ? exc.reason : event.cancelledReason,
    isSeries: event.recurrence !== null,
    hasException: exc !== undefined,
    registration: event.registration,
  };
}

function overlapsWindow(startAt: number, endAt: number, fromMs: number, toMs: number): boolean {
  return startAt < toMs && endAt > fromMs;
}

/**
 * Shared occurrence expander for both client and server.
 * Clamps range to at most 186 days per call per spec section 6.
 */
export function expand(
  series: PublicEvent,
  exceptions: ReadonlyArray<EventException>,
  fromMs: number,
  toMs: number,
): EventOccurrence[] {
  const clampedToMs = Math.min(toMs, fromMs + MAX_EXPAND_DAYS * MS_PER_DAY);
  if (clampedToMs <= fromMs) return [];

  // One-off event
  if (!series.recurrence) {
    const startAt = series.allDay ? getAllDayBounds(series.startAt, series.endAt).startAt : series.startAt;
    const endAt = series.allDay ? getAllDayBounds(series.startAt, series.endAt).endAt : series.endAt;
    if (!overlapsWindow(startAt, endAt, fromMs, clampedToMs)) return [];
    const singleExc = exceptions.find((e) => e.occurrenceKey === 'single');
    return [makeOccurrence(series, 'single', startAt, endAt, singleExc)];
  }

  const rule = series.recurrence;
  const excMap = new Map<string, EventException>();
  for (const e of exceptions) {
    excMap.set(e.occurrenceKey, e);
  }

  const startLocal = toZoneDate(series.startAt, APP_TIMEZONE);
  const startHour = series.allDay ? 0 : startLocal.getHours();
  const startMin = series.allDay ? 0 : startLocal.getMinutes();
  const durationMs = series.allDay
    ? Math.max(MS_PER_DAY, getAllDayBounds(series.startAt, series.endAt).endAt - getAllDayBounds(series.startAt, series.endAt).startAt)
    : Math.max(60 * 1000, series.endAt - series.startAt);

  const effectiveUntilDate =
    series.seriesEndDate && (!rule.untilDate || series.seriesEndDate < rule.untilDate)
      ? series.seriesEndDate
      : rule.endMode === 'until_date'
        ? rule.untilDate ?? null
        : null;

  const hasCountLimit = rule.endMode === 'count' && Boolean(rule.count);
  const maxCount = hasCountLimit ? Math.min(rule.count!, MAX_SERIES_COUNT) : Infinity;
  const results: EventOccurrence[] = [];
  const emittedKeys = new Set<string>();

  const startY = startLocal.getFullYear();
  const startM = startLocal.getMonth() + 1;
  const startD = startLocal.getDate();
  const startOrigMs = lagosLocalToUtcMs(startY, startM, startD, startHour, startMin);
  const startUtcDate = Date.UTC(startY, startM - 1, startD);
  const startWeekSunday = sundayOfWeekUtc(startY, startM, startD);

  // Subtract duration plus a 1-day buffer so multi-day occurrences overlapping `fromMs` are kept
  const searchStartLocal = toZoneDate(fromMs - durationMs - MS_PER_DAY, APP_TIMEZONE);
  const searchStartUtcDate = Date.UTC(
    searchStartLocal.getFullYear(),
    searchStartLocal.getMonth(),
    searchStartLocal.getDate(),
  );

  const endSearchDateKey = formatLagosDateKey(clampedToMs + MS_PER_DAY);
  let generated = 0;

  const pushCandidate = (y: number, m: number, d: number): boolean => {
    const dateKey = `${y}-${pad2(m)}-${pad2(d)}`;
    if (effectiveUntilDate && dateKey > effectiveUntilDate) return false;

    const origStartMs = lagosLocalToUtcMs(y, m, d, startHour, startMin);
    if (origStartMs < startOrigMs) {
      return true;
    }

    if (hasCountLimit) {
      generated++;
      if (generated > maxCount) return false;
    }

    const origEndMs = origStartMs + durationMs;
    const key = formatLagosOccurrenceKey(origStartMs);
    const exc = excMap.get(key);
    const occ = makeOccurrence(series, key, origStartMs, origEndMs, exc);

    if (overlapsWindow(occ.startAt, occ.endAt, fromMs, clampedToMs)) {
      results.push(occ);
      emittedKeys.add(key);
    }

    return dateKey <= endSearchDateKey || occ.startAt < clampedToMs;
  };

  if (rule.freq === 'daily') {
    const interval = Math.max(1, Math.min(30, rule.interval));
    const stepMs = interval * MS_PER_DAY;
    let curUtc = startUtcDate;
    if (!hasCountLimit && searchStartUtcDate > startUtcDate) {
      const skippedSteps = Math.floor((searchStartUtcDate - startUtcDate) / stepMs);
      curUtc = startUtcDate + skippedSteps * stepMs;
    }
    let safety = 0;
    while (safety < 15000 && generated < maxCount) {
      safety++;
      const dt = new Date(curUtc);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth() + 1;
      const d = dt.getUTCDate();
      const dateKey = `${y}-${pad2(m)}-${pad2(d)}`;
      if (effectiveUntilDate && dateKey > effectiveUntilDate) break;
      if (dateKey > endSearchDateKey) break;
      if (!pushCandidate(y, m, d)) break;
      curUtc += stepMs;
    }
  } else if (rule.freq === 'weekly') {
    const interval = Math.max(1, Math.min(4, rule.interval));
    const stepMs = interval * 7 * MS_PER_DAY;
    const weekdays = Array.from(
      new Set(
        (rule.weekdays && rule.weekdays.length > 0 ? rule.weekdays : [startLocal.getDay()]).filter(
          (w) => w >= 0 && w <= 6,
        ),
      ),
    ).sort((a, b) => a - b);

    let weekSunday = startWeekSunday;
    if (!hasCountLimit && searchStartUtcDate > startWeekSunday) {
      const skippedSteps = Math.floor((searchStartUtcDate - startWeekSunday) / stepMs);
      weekSunday = startWeekSunday + skippedSteps * stepMs;
    }
    let safety = 0;
    while (safety < 2000 && generated < maxCount) {
      safety++;
      const ws = new Date(weekSunday);
      const wsKey = `${ws.getUTCFullYear()}-${pad2(ws.getUTCMonth() + 1)}-${pad2(ws.getUTCDate())}`;
      if (effectiveUntilDate && wsKey > effectiveUntilDate) break;
      if (wsKey > endSearchDateKey) break;

      let keepGoing = true;
      for (const wd of weekdays) {
        const dayUtc = weekSunday + wd * MS_PER_DAY;
        if (dayUtc < startUtcDate) continue;
        const dt = new Date(dayUtc);
        if (!pushCandidate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())) {
          keepGoing = false;
          break;
        }
      }
      if (!keepGoing) break;
      weekSunday += stepMs;
    }
  } else {
    const interval = Math.max(1, Math.min(12, rule.interval));
    let y = startY;
    let m = startM;
    if (!hasCountLimit) {
      const startMonthIndex = startY * 12 + (startM - 1);
      const searchMonthIndex = searchStartLocal.getFullYear() * 12 + searchStartLocal.getMonth();
      if (searchMonthIndex > startMonthIndex) {
        const skippedSteps = Math.floor((searchMonthIndex - startMonthIndex) / interval);
        const targetMonthIndex = startMonthIndex + skippedSteps * interval;
        y = Math.floor(targetMonthIndex / 12);
        m = (targetMonthIndex % 12) + 1;
      }
    }
    let safety = 0;
    while (safety < 1200 && generated < maxCount) {
      safety++;
      const monthFirstKey = `${y}-${pad2(m)}-01`;
      if (effectiveUntilDate && monthFirstKey > effectiveUntilDate) break;
      if (monthFirstKey > endSearchDateKey) break;

      let targetDay: number | null = null;
      if (rule.freq === 'monthly_date') {
        const dom = rule.dayOfMonth ?? startD;
        targetDay = dom <= daysInMonth(y, m) ? dom : null;
      } else {
        targetDay = getNthWeekdayOfMonth(y, m, rule.weekday ?? startLocal.getDay(), rule.nth ?? 1);
      }

      if (targetDay !== null) {
        const candUtc = Date.UTC(y, m - 1, targetDay);
        if (candUtc >= startUtcDate) {
          if (!pushCandidate(y, m, targetDay)) break;
        }
      }

      const nextMonthIdx = m - 1 + interval;
      y += Math.floor(nextMonthIdx / 12);
      m = (nextMonthIdx % 12) + 1;
    }
  }

  // Include any exception moved INTO this window from outside the search window
  for (const exc of exceptions) {
    if (emittedKeys.has(exc.occurrenceKey)) continue;
    if (exc.startAt === null) continue;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(exc.occurrenceKey);
    if (match) {
      const origDateKey = `${match[1]}-${match[2]}-${match[3]}`;
      if (effectiveUntilDate && origDateKey > effectiveUntilDate) continue;
    }
    const excEnd = exc.endAt ?? exc.startAt + durationMs;
    if (!overlapsWindow(exc.startAt, excEnd, fromMs, clampedToMs)) continue;
    const origStartMs = match
      ? lagosLocalToUtcMs(
          Number(match[1]),
          Number(match[2]),
          Number(match[3]),
          Number(match[4]),
          Number(match[5]),
        )
      : exc.startAt;
    results.push(makeOccurrence(series, exc.occurrenceKey, origStartMs, origStartMs + durationMs, exc));
  }

  results.sort((a, b) => a.startAt - b.startAt);
  return results;
}

export function getAllDayBounds(startAt: number, endAt: number): { startAt: number; endAt: number } {
  const s = toZoneDate(startAt, APP_TIMEZONE);
  const e = toZoneDate(Math.max(startAt, endAt - 1), APP_TIMEZONE);
  const normStart = lagosLocalToUtcMs(s.getFullYear(), s.getMonth() + 1, s.getDate(), 0, 0);
  const normEnd = lagosLocalToUtcMs(e.getFullYear(), e.getMonth() + 1, e.getDate(), 23, 59) + 60 * 1000;
  return {
    startAt: normStart,
    endAt: Math.max(normStart + MS_PER_DAY, normEnd),
  };
}

export function dayBeforeDateKey(dateKey: string): string {
  const [y, m, d] = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(y, m - 1, d) - MS_PER_DAY);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function getNextOccurrence(
  event: PublicEvent,
  afterMs: number,
  windowDays: number = MAX_EXPAND_DAYS,
): EventOccurrence | null {
  const endMs = afterMs + Math.min(windowDays, MAX_EXPAND_DAYS) * MS_PER_DAY;
  const list = expand(event, event.exceptions, afterMs, endMs);
  return list[0] ?? null;
}

/**
 * Looks up a single occurrence by its key ('single' or 'YYYY-MM-DDTHH:mm').
 * Centers the expand() window on an exception's moved start time so occurrences
 * shifted more than 2–3 days still resolve.
 */
export function findOccurrenceByKey(
  event: PublicEvent,
  occKey: string,
): EventOccurrence | null {
  if (!event.recurrence) {
    if (occKey !== 'single') return null;
    const singleExc = event.exceptions.find((e) => e.occurrenceKey === 'single');
    const winStart = Math.min(event.startAt, singleExc?.startAt ?? event.startAt) - MS_PER_DAY;
    const winEnd =
      Math.max(event.endAt, singleExc?.endAt ?? singleExc?.startAt ?? event.endAt) + MS_PER_DAY;
    const list = expand(event, event.exceptions, winStart, winEnd);
    return list[0] ?? null;
  }

  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(occKey);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    return null;
  }

  const exc = event.exceptions.find((e) => e.occurrenceKey === occKey);
  const approx = Date.UTC(year, month - 1, day, 0, 0);
  const targetStart = exc?.startAt ?? approx;
  const targetEnd = exc?.endAt ?? targetStart;
  const list = expand(
    event,
    event.exceptions,
    targetStart - 2 * MS_PER_DAY,
    targetEnd + 3 * MS_PER_DAY,
  );
  return list.find((o) => o.occurrenceKey === occKey) ?? null;
}
