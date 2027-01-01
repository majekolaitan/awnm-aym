import { TZDate } from '@date-fns/tz';
import { APP_TIMEZONE } from './constants';

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

const MONTHS_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const DAYS_FULL = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
] as const;

export function toZoneDate(ms: number, tz: string = APP_TIMEZONE): TZDate {
  return new TZDate(ms, tz);
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatTime12(hour: number, minute: number): string {
  const suffix = hour >= 12 ? 'pm' : 'am';
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${pad2(minute)} ${suffix}`;
}

export function formatDateTime(ms: number, tz: string = APP_TIMEZONE, includeTime = true): string {
  const d = toZoneDate(ms, tz);
  const datePart = `${DAYS_SHORT[d.getDay()]} ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  if (!includeTime) return datePart;
  return `${datePart}, ${formatTime12(d.getHours(), d.getMinutes())}`;
}

export function formatDateRange(
  startAt: number,
  endAt: number,
  allDay: boolean,
  tz: string = APP_TIMEZONE,
): string {
  const s = toZoneDate(startAt, tz);
  const e = toZoneDate(endAt, tz);
  const sameDay =
    s.getFullYear() === e.getFullYear() &&
    s.getMonth() === e.getMonth() &&
    s.getDate() === e.getDate();

  if (allDay) {
    const inclusiveEndMs = Math.max(startAt, endAt - 1);
    const endLocal = toZoneDate(inclusiveEndMs, tz);
    const sameAllDay =
      s.getFullYear() === endLocal.getFullYear() &&
      s.getMonth() === endLocal.getMonth() &&
      s.getDate() === endLocal.getDate();
    const startLabel = formatDateTime(startAt, tz, false);
    if (sameAllDay) return `${startLabel} (all day)`;
    return `${startLabel} – ${formatDateTime(inclusiveEndMs, tz, false)}`;
  }

  if (sameDay) {
    return `${formatDateTime(startAt, tz, true)} – ${formatTime12(e.getHours(), e.getMinutes())}`;
  }
  return `${formatDateTime(startAt, tz, true)} – ${formatDateTime(endAt, tz, true)}`;
}

export function formatDualDateTime(
  startAt: number,
  endAt: number,
  allDay: boolean,
  timezone: string,
): string {
  const lagos = formatDateRange(startAt, endAt, allDay, APP_TIMEZONE);
  if (!timezone || timezone === APP_TIMEZONE) return lagos;
  const local = formatDateRange(startAt, endAt, allDay, timezone);
  return `${lagos} WAT (${local} ${timezone})`;
}

export function formatLagosDateKey(ms: number): string {
  const d = toZoneDate(ms, APP_TIMEZONE);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatLagosOccurrenceKey(ms: number): string {
  const d = toZoneDate(ms, APP_TIMEZONE);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDayHeading(dateKey: string): string {
  const [y, m, d] = parseDateKey(dateKey);
  const dt = new TZDate(y, m - 1, d, 12, 0, 0, 0, APP_TIMEZONE);
  return `${DAYS_FULL[dt.getDay()]} ${d} ${MONTHS_FULL[m - 1]}`;
}

export function formatMonthHeading(year: number, monthZeroIdx: number): string {
  return `${MONTHS_FULL[monthZeroIdx]} ${year}`;
}

export function parseDateKey(dateKey: string): [number, number, number] {
  const parts = dateKey.split('-');
  return [
    Number(parts[0] ?? 2027),
    Number(parts[1] ?? 1),
    Number(parts[2] ?? 1),
  ];
}

export function lagosLocalToUtcMs(
  year: number,
  monthOneIdx: number,
  day: number,
  hour = 0,
  minute = 0,
): number {
  return new TZDate(year, monthOneIdx - 1, day, hour, minute, 0, 0, APP_TIMEZONE).getTime();
}

export function parseLocalDateTimeInput(value: string, tz: string = APP_TIMEZONE): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const dt = new TZDate(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    0,
    0,
    tz,
  );
  const ms = dt.getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function formatLocalDateTimeInput(ms: number, tz: string = APP_TIMEZONE): string {
  const d = toZoneDate(ms, tz);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatTimeOnly(ms: number, allDay: boolean, tz: string = APP_TIMEZONE): string {
  if (allDay) return 'All day';
  const d = toZoneDate(ms, tz);
  return formatTime12(d.getHours(), d.getMinutes());
}

export function formatNaira(kobo: number): string {
  if (!kobo || kobo <= 0) return 'Free';
  const naira = Math.round(kobo / 100);
  return `₦${naira.toLocaleString('en-NG')}`;
}

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function stripAccents(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function slugify(title: string): string {
  const clean = stripAccents(title)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return clean || 'event';
}

export function normalizeNigerianPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, '');
  if (!digits) return null;

  if (digits.startsWith('+')) {
    const cleaned = digits.slice(1);
    if (cleaned.length >= 10 && cleaned.length <= 15) return `+${cleaned}`;
    return null;
  }

  if (digits.startsWith('234') && digits.length >= 13 && digits.length <= 14) {
    return `+${digits}`;
  }
  if (digits.startsWith('0') && digits.length === 11) {
    return `+234${digits.slice(1)}`;
  }
  if (digits.length === 10 && /^[789]/.test(digits)) {
    return `+234${digits}`;
  }
  return null;
}

export function formatPhoneForCsv(phone: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('234') && digits.length === 13) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`;
  }
  return digits;
}

export function formatWhatsAppUrl(phone: string, text?: string): string {
  const digits = phone.replace(/\D/g, '');
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/';
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

export function formatMapsUrl(venue: string, street: string, town: string, state: string): string {
  const query = [venue, street, town, state === 'Outside Nigeria' ? '' : state]
    .filter(Boolean)
    .join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function formatGoogleCalendarUrl(opts: {
  title: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  details: string;
  location: string;
}): string {
  const fmtUtc = (ms: number): string => {
    const d = new Date(ms);
    return (
      `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
      `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}00Z`
    );
  };
  const fmtDate = (ms: number): string => {
    const d = toZoneDate(ms, APP_TIMEZONE);
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  };

  let dates: string;
  if (opts.allDay) {
    const lastD = toZoneDate(Math.max(opts.startAt, opts.endAt - 1), APP_TIMEZONE);
    const nextAfterLast = new Date(
      Date.UTC(lastD.getFullYear(), lastD.getMonth(), lastD.getDate() + 1),
    );
    const endStr = `${nextAfterLast.getUTCFullYear()}${pad2(nextAfterLast.getUTCMonth() + 1)}${pad2(nextAfterLast.getUTCDate())}`;
    dates = `${fmtDate(opts.startAt)}/${endStr}`;
  } else {
    dates = `${fmtUtc(opts.startAt)}/${fmtUtc(opts.endAt)}`;
  }

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: opts.title,
    dates,
    details: opts.details,
    location: opts.location,
    ctz: APP_TIMEZONE,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  let str = value == null ? '' : String(value);
  if (str.length > 0 && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsv(headers: string[], rows: Array<Array<string | number | null>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function catDataAttr(hex: string): string {
  return hex.replace(/^#/, '').toUpperCase();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getEventPath(slug: string, code: string, dateKey?: string): string {
  const base = `/e/${slug}-${code}`;
  return dateKey ? `${base}?d=${encodeURIComponent(dateKey)}` : base;
}

export function extractEventCodeFromParam(slugCode: string): string {
  const match = /-([0-9A-HJKMNP-TV-Z]{6})$/i.exec(slugCode);
  if (match && match[1]) return match[1].toUpperCase();
  return slugCode.toUpperCase();
}
