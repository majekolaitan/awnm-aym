import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { extractEventCodeFromParam } from '../../shared/format';
import { expand, findOccurrenceByKey, getNextOccurrence } from '../../shared/recurrence';
import type { PublicEvent } from '../../shared/types';
import { jsonError, type AppEnv } from '../auth/middleware';
import { events, eventFamilies } from '../db/schema';
import {
  getAvailability,
  loadEventsWithFamiliesAndExceptions,
  mapPublicEvent,
} from '../services/events';
import { buildIcsCalendar } from '../services/ics';

export const publicRoutes = new Hono<AppEnv>();

// Public runtime config (non-secret values only)
publicRoutes.get('/config', (c) => {
  return c.json({
    appName: c.env.APP_NAME,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
    vapidPublicKey: c.env.VAPID_PUBLIC_KEY,
    googleEnabled: Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET),
    privacyContact: {
      name: c.env.PRIVACY_CONTACT_NAME,
      email: c.env.PRIVACY_CONTACT_EMAIL,
      phone: c.env.PRIVACY_CONTACT_PHONE,
    },
  });
});

// Cached catalogue from CatalogueDO with ETag / 304 support
publicRoutes.get('/catalogue', async (c) => {
  const id = c.env.CATALOGUE.idFromName('singleton');
  const stub = c.env.CATALOGUE.get(id);
  const headers = new Headers();
  const inm = c.req.header('If-None-Match');
  if (inm) headers.set('If-None-Match', inm);
  return stub.fetch('https://internal/catalogue', { headers });
});

// Paginated older past events (50 at a time)
publicRoutes.get('/events/past', async (c) => {
  const db = c.get('db');
  const beforeParam = Number(c.req.query('before') || Date.now());
  const before = Number.isFinite(beforeParam) ? beforeParam : Date.now();
  const beforeId = c.req.query('beforeId') || '';
  const limit = 50;

  const cursorClause = beforeId
    ? or(lt(events.endAt, before), and(eq(events.endAt, before), lt(events.id, beforeId)))
    : lt(events.endAt, before);

  const rows = await db
    .select()
    .from(events)
    .where(
      and(
        inArray(events.status, ['published', 'cancelled']),
        sql`${events.recurrenceJson} IS NULL`,
        cursorClause,
      ),
    )
    .orderBy(desc(events.endAt), desc(events.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const rel = await loadEventsWithFamiliesAndExceptions(db, page);
  const items: PublicEvent[] = page
    .map((ev) => {
      const r = rel.get(ev.id);
      return r ? mapPublicEvent(ev, r.fam, r.excs) : null;
    })
    .filter((x): x is PublicEvent => x !== null);

  return c.json({
    events: items,
    hasMore,
    nextBefore: items.length > 0 ? items[items.length - 1]?.endAt ?? null : null,
    nextBeforeId: items.length > 0 ? items[items.length - 1]?.id ?? null : null,
  });
});

// Live event detail + occurrence availability (places left, bank details if paid & open)
publicRoutes.get('/events/:code', async (c) => {
  const db = c.get('db');
  const code = extractEventCodeFromParam(c.req.param('code'));
  const occKeyParam = c.req.query('occ') || 'single';

  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.code, code))
    .get();
  if (!fam) {
    return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  }

  const segRows = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.familyId, fam.id),
        inArray(events.status, ['published', 'cancelled']),
      ),
    );
  if (segRows.length === 0) {
    return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  }

  const rel = await loadEventsWithFamiliesAndExceptions(db, segRows);
  const segments = segRows
    .map((ev) => {
      const r = rel.get(ev.id);
      return r ? { row: ev, pub: mapPublicEvent(ev, r.fam, r.excs) } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.pub.startAt - b.pub.startAt);

  const primary = segments[segments.length - 1];
  if (!primary) {
    return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  }

  // Pick segment matching requested eventId, date (`d`), or occurrenceKey (`occ`) if series is split
  const targetEventId = c.req.query('eventId');
  const requestedDate = c.req.query('d') || '';
  const matchDate = requestedDate || (/^\d{4}-\d{2}-\d{2}/.test(occKeyParam) ? occKeyParam.slice(0, 10) : '');

  let selected = targetEventId ? segments.find((s) => s.pub.id === targetEventId) : undefined;
  if (!selected && matchDate) {
    const [my, mm, md] = matchDate.split('-').map(Number);
    if (my && mm && md) {
      const approx = Date.UTC(my, mm - 1, md, 0, 0);
      for (const seg of segments) {
        const list = expand(seg.pub, seg.pub.exceptions, approx - 2 * 86400000, approx + 3 * 86400000);
        if (
          list.some(
            (o) =>
              o.occurrenceKey === occKeyParam ||
              o.date === matchDate ||
              o.originalDate === matchDate,
          )
        ) {
          selected = seg;
          break;
        }
      }
    }
  }
  if (!selected) {
    const now = Date.now();
    selected =
      segments.find((seg) => {
        const list = expand(seg.pub, seg.pub.exceptions, now - 86400000, now + 185 * 86400000);
        return list.some((o) => o.endAt >= now);
      }) ?? primary;
  }

  const bank =
    selected.row.bankName && selected.row.bankAccountName && selected.row.bankAccountNumber
      ? {
          bankName: selected.row.bankName,
          accountName: selected.row.bankAccountName,
          accountNumber: selected.row.bankAccountNumber,
        }
      : null;

  let effectiveOccKey = selected.pub.recurrence ? '' : 'single';
  if (selected.pub.recurrence) {
    if (occKeyParam && occKeyParam !== 'single') {
      effectiveOccKey = occKeyParam;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(matchDate)) {
      const approx = Date.parse(`${matchDate}T00:00:00Z`);
      if (!Number.isNaN(approx)) {
        const matchedOcc = expand(
          selected.pub,
          selected.pub.exceptions,
          approx - 2 * 86400000,
          approx + 3 * 86400000,
        ).find((o) => o.date === matchDate || o.originalDate === matchDate);
        effectiveOccKey = matchedOcc?.occurrenceKey ?? '';
      }
    }
    if (!effectiveOccKey) {
      const now = Date.now();
      const nextOcc =
        getNextOccurrence(selected.pub, now - 86400000) ??
        getNextOccurrence(selected.pub, selected.pub.startAt - 86400000);
      effectiveOccKey = nextOcc?.occurrenceKey ?? 'single';
    }
  }

  const availability = await getAvailability(db, selected.pub, effectiveOccKey, bank);

  return c.json({
    event: selected.pub,
    segments: segments.map((s) => s.pub),
    availability,
  });
});

// RFC 5545 .ics calendar export (whole family incl. split series, or single occurrence)
publicRoutes.get('/events/:code/calendar.ics', async (c) => {
  const db = c.get('db');
  const code = extractEventCodeFromParam(c.req.param('code'));
  const occKey = c.req.query('occ');

  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.code, code))
    .get();
  if (!fam) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const segRows = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.familyId, fam.id),
        inArray(events.status, ['published', 'cancelled']),
      ),
    );
  if (segRows.length === 0) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const rel = await loadEventsWithFamiliesAndExceptions(db, segRows);
  const pubEvents = segRows
    .map((ev) => {
      const r = rel.get(ev.id);
      return r ? mapPublicEvent(ev, r.fam, r.excs) : null;
    })
    .filter((x): x is PublicEvent => x !== null)
    .sort((a, b) => a.startAt - b.startAt);

  let ics: string;
  if (occKey && occKey !== 'all') {
    let foundOcc: { ev: PublicEvent; occ: ReturnType<typeof expand>[number] } | null = null;
    for (const ev of pubEvents) {
      const hit = findOccurrenceByKey(ev, occKey);
      if (hit) {
        foundOcc = { ev, occ: hit };
        break;
      }
    }
    if (!foundOcc) return jsonError(c, 404, 'NOT_FOUND', 'Occurrence not found.');
    ics = buildIcsCalendar({
      events: pubEvents,
      baseUrl: c.get('origin'),
      singleOccurrence: {
        event: foundOcc.ev,
        occurrenceKey: foundOcc.occ.occurrenceKey,
        startAt: foundOcc.occ.startAt,
        endAt: foundOcc.occ.endAt,
        allDay: foundOcc.occ.allDay,
        title: foundOcc.occ.title,
        description: foundOcc.occ.description,
        venue: foundOcc.occ.venue,
        street: foundOcc.occ.street,
        town: foundOcc.occ.town,
        state: foundOcc.occ.state,
        onlineOnly: foundOcc.occ.onlineOnly,
        onlineLink: foundOcc.occ.onlineLink,
        cancelled: foundOcc.occ.cancelled,
      },
    });
  } else {
    ics = buildIcsCalendar({ events: pubEvents, baseUrl: c.get('origin') });
  }

  return new Response(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fam.slug}-${fam.code}.ics"`,
      'Cache-Control': 'public, max-age=300',
    },
  });
});

// Serve public flyers from Workers KV (receipts are strictly blocked here)
publicRoutes.get('/files/:key{.+}', async (c) => {
  let key: string;
  try {
    key = decodeURIComponent(c.req.param('key'));
  } catch {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid file key.');
  }
  if (!key.startsWith('flyer/')) {
    return jsonError(c, 403, 'FORBIDDEN', 'Access denied.');
  }
  const obj = await c.env.FILES.get(key, { type: 'arrayBuffer' });
  if (!obj) {
    return jsonError(c, 404, 'NOT_FOUND', 'File not found.');
  }
  return new Response(obj, {
    status: 200,
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
