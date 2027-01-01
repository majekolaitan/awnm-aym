import { APP_TIMEZONE } from '../../shared/constants';
import { pad2, toZoneDate } from '../../shared/format';
import type { EventException, PublicEvent, RecurrenceRule } from '../../shared/types';

const ICS_WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

function escapeIcs(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

const utf8Encoder = new TextEncoder();

function foldLine(line: string): string {
  if (utf8Encoder.encode(line).byteLength <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;

  for (const ch of Array.from(line)) {
    const chBytes = utf8Encoder.encode(ch).byteLength;
    if (currentBytes + chBytes > limit && current.length > 0) {
      parts.push(current);
      current = ch;
      currentBytes = chBytes;
      limit = 74; // Continuation line begins with a single space octet
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    parts.push(current);
  }
  return parts.join('\r\n ');
}

function formatLagosIcsDateTime(ms: number): string {
  const d = toZoneDate(ms, APP_TIMEZONE);
  return (
    `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}${pad2(d.getMinutes())}00`
  );
}

function formatLagosIcsDate(ms: number): string {
  const d = toZoneDate(ms, APP_TIMEZONE);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
}

function formatLagosIcsExclusiveEndDate(startAt: number, endAt: number): string {
  const last = toZoneDate(Math.max(startAt, endAt - 1), APP_TIMEZONE);
  const next = new Date(Date.UTC(last.getFullYear(), last.getMonth(), last.getDate() + 1));
  return `${next.getUTCFullYear()}${pad2(next.getUTCMonth() + 1)}${pad2(next.getUTCDate())}`;
}

function formatUtcStamp(ms: number): string {
  const d = new Date(ms);
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  );
}

function parseOccKeyToIcs(occKey: string, allDay: boolean): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(occKey);
  if (!m) return occKey.replace(/[-:]/g, '');
  if (allDay) return `${m[1]}${m[2]}${m[3]}`;
  return `${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}00`;
}

function buildRRule(
  rule: RecurrenceRule,
  startAt: number,
  seriesEndDate: string | null,
  allDay: boolean,
): string {
  const parts: string[] = [];
  if (rule.freq === 'daily') {
    parts.push('FREQ=DAILY');
    if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  } else if (rule.freq === 'weekly') {
    parts.push('FREQ=WEEKLY');
    if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
    parts.push('WKST=SU');
    const start = toZoneDate(startAt, APP_TIMEZONE);
    const days = rule.weekdays && rule.weekdays.length > 0 ? rule.weekdays : [start.getDay()];
    parts.push(`BYDAY=${days.map((d) => ICS_WEEKDAYS[d] ?? 'SA').join(',')}`);
  } else if (rule.freq === 'monthly_date') {
    parts.push('FREQ=MONTHLY');
    if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
    if (rule.dayOfMonth) parts.push(`BYMONTHDAY=${rule.dayOfMonth}`);
  } else {
    parts.push('FREQ=MONTHLY');
    if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
    const dayCode = ICS_WEEKDAYS[rule.weekday ?? 6] ?? 'SA';
    const nth = rule.nth ?? 1;
    parts.push(`BYDAY=${nth}${dayCode}`);
  }

  const effectiveUntil =
    seriesEndDate && (!rule.untilDate || seriesEndDate < rule.untilDate)
      ? seriesEndDate
      : rule.endMode === 'until_date'
        ? rule.untilDate ?? null
        : null;

  if (effectiveUntil) {
    const ymd = effectiveUntil.replace(/-/g, '');
    parts.push(allDay ? `UNTIL=${ymd}` : `UNTIL=${ymd}T225959Z`);
  } else if (rule.endMode === 'count' && rule.count) {
    parts.push(`COUNT=${rule.count}`);
  }

  return `RRULE:${parts.join(';')}`;
}

function buildLocation(venue: string, street: string, town: string, state: string, onlineOnly: boolean): string {
  if (onlineOnly) return 'Online';
  return [venue, street, town, state === 'Outside Nigeria' ? '' : state].filter(Boolean).join(', ');
}

function buildVEventLines(
  ev: PublicEvent,
  uid: string,
  dtStamp: string,
  eventUrl: string,
  excOverride?: EventException,
): string[] {
  const startAt = excOverride?.startAt ?? ev.startAt;
  const endAt = excOverride?.endAt ?? ev.endAt;
  const allDay = excOverride?.allDay ?? ev.allDay;
  const title = excOverride?.title ?? ev.title;
  const description = excOverride?.description ?? ev.description;
  const venue = excOverride?.venue ?? ev.venue;
  const street = excOverride?.street ?? ev.street;
  const town = excOverride?.town ?? ev.town;
  const state = excOverride?.state ?? ev.state;
  const onlineOnly = excOverride?.onlineOnly ?? ev.onlineOnly;
  const onlineLink = excOverride?.onlineLink ?? ev.onlineLink;
  const location = buildLocation(venue, street, town, state, onlineOnly);

  const lines: string[] = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${dtStamp}`];

  if (excOverride) {
    if (ev.allDay) {
      lines.push(`RECURRENCE-ID;VALUE=DATE:${parseOccKeyToIcs(excOverride.occurrenceKey, true)}`);
    } else {
      lines.push(`RECURRENCE-ID;TZID=${APP_TIMEZONE}:${parseOccKeyToIcs(excOverride.occurrenceKey, false)}`);
    }
  }

  if (allDay) {
    lines.push(`DTSTART;VALUE=DATE:${formatLagosIcsDate(startAt)}`);
    lines.push(`DTEND;VALUE=DATE:${formatLagosIcsExclusiveEndDate(startAt, endAt)}`);
  } else {
    lines.push(`DTSTART;TZID=${APP_TIMEZONE}:${formatLagosIcsDateTime(startAt)}`);
    lines.push(`DTEND;TZID=${APP_TIMEZONE}:${formatLagosIcsDateTime(endAt)}`);
  }

  lines.push(`SUMMARY:${escapeIcs(title)}`);
  if (location) lines.push(`LOCATION:${escapeIcs(location)}`);

  const descParts = [description, onlineLink ? `Online: ${onlineLink}` : '', `Details: ${eventUrl}`].filter(Boolean);
  if (descParts.length > 0) {
    lines.push(`DESCRIPTION:${escapeIcs(descParts.join('\n\n'))}`);
  }
  lines.push(`URL:${eventUrl}`);
  if (ev.status === 'cancelled' || excOverride?.cancelled) {
    lines.push('STATUS:CANCELLED');
  }

  if (!excOverride && ev.recurrence) {
    lines.push(buildRRule(ev.recurrence, ev.startAt, ev.seriesEndDate, ev.allDay));
    const cancelled = ev.exceptions.filter((e) => e.cancelled);
    if (cancelled.length > 0) {
      const vals = cancelled.map((e) => parseOccKeyToIcs(e.occurrenceKey, ev.allDay));
      if (ev.allDay) {
        lines.push(`EXDATE;VALUE=DATE:${vals.join(',')}`);
      } else {
        lines.push(`EXDATE;TZID=${APP_TIMEZONE}:${vals.join(',')}`);
      }
    }
  }

  lines.push('END:VEVENT');
  return lines;
}

export function buildIcsCalendar(opts: {
  events: PublicEvent[];
  baseUrl: string;
  singleOccurrence?: {
    event: PublicEvent;
    occurrenceKey: string;
    startAt: number;
    endAt: number;
    allDay: boolean;
    title: string;
    description: string;
    venue: string;
    street: string;
    town: string;
    state: string;
    onlineOnly: boolean;
    onlineLink: string;
    cancelled: boolean;
  };
}): string {
  const dtStamp = formatUtcStamp(Date.now());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AWNM AYM//AY Events & Programmes//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    `TZID:${APP_TIMEZONE}`,
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0100',
    'TZNAME:WAT',
    'DTSTART:19700101T000000',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  if (opts.singleOccurrence) {
    const s = opts.singleOccurrence;
    const url = `${opts.baseUrl}/e/${s.event.slug}-${s.event.code}?d=${encodeURIComponent(s.occurrenceKey.slice(0, 10))}`;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${s.event.id}-${s.occurrenceKey}@ay-events`);
    lines.push(`DTSTAMP:${dtStamp}`);
    if (s.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatLagosIcsDate(s.startAt)}`);
      lines.push(`DTEND;VALUE=DATE:${formatLagosIcsExclusiveEndDate(s.startAt, s.endAt)}`);
    } else {
      lines.push(`DTSTART;TZID=${APP_TIMEZONE}:${formatLagosIcsDateTime(s.startAt)}`);
      lines.push(`DTEND;TZID=${APP_TIMEZONE}:${formatLagosIcsDateTime(s.endAt)}`);
    }
    lines.push(`SUMMARY:${escapeIcs(s.title)}`);
    const loc = buildLocation(s.venue, s.street, s.town, s.state, s.onlineOnly);
    if (loc) lines.push(`LOCATION:${escapeIcs(loc)}`);
    const desc = [s.description, s.onlineLink ? `Online: ${s.onlineLink}` : '', `Details: ${url}`]
      .filter(Boolean)
      .join('\n\n');
    if (desc) lines.push(`DESCRIPTION:${escapeIcs(desc)}`);
    lines.push(`URL:${url}`);
    if (s.cancelled) lines.push('STATUS:CANCELLED');
    lines.push('END:VEVENT');
  } else {
    for (const ev of opts.events) {
      const url = `${opts.baseUrl}/e/${ev.slug}-${ev.code}`;
      lines.push(...buildVEventLines(ev, `${ev.id}@ay-events`, dtStamp, url));
      for (const exc of ev.exceptions) {
        if (!exc.cancelled) {
          lines.push(...buildVEventLines(ev, `${ev.id}@ay-events`, dtStamp, url, exc));
        }
      }
    }
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
