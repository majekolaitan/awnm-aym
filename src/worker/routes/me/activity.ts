import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { getDefaultFeedUnitIds } from '../../../shared/permissions';
import type { TicketSummary, Unit } from '../../../shared/types';
import { requireAuth, type AppEnv } from '../../auth/middleware';
import { chunkArray } from '../../db';
import {
  attendees,
  events,
  eventFamilies,
  exceptions,
  notifications,
  profiles,
  submissions,
  units,
} from '../../db/schema';
import { resolveOccurrenceSnapshot } from '../../services/events';
import { signToken, tokenExpirySeconds } from '../../services/tokens';

export const activityRoutes = new Hono<AppEnv>();

activityRoutes.get('/me/tickets', requireAuth, async (c) => {
  const db = c.get('db');
  const authUser = c.get('user')!;
  const now = Date.now();

  const rows = await db
    .select({
      subId: submissions.id,
      paymentRef: submissions.paymentRef,
      isGroup: submissions.isGroup,
      eventId: submissions.eventId,
      occKey: submissions.occurrenceKey,
      status: submissions.status,
      feeKobo: submissions.feeKobo,
      totalDueKobo: submissions.totalDueKobo,
      holdExpiresAt: submissions.holdExpiresAt,
      attId: attendees.id,
      number: attendees.number,
      attName: attendees.name,
      gender: attendees.gender,
      ageGroup: attendees.ageGroup,
      cancelledAt: attendees.cancelledAt,
      familyId: events.familyId,
      code: eventFamilies.code,
      slug: eventFamilies.slug,
      eventTitle: events.title,
      eventStatus: events.status,
      startAt: events.startAt,
      endAt: events.endAt,
      allDay: events.allDay,
      venue: events.venue,
      town: events.town,
      onlineOnly: events.onlineOnly,
      recurrenceJson: events.recurrenceJson,
      unitName: units.name,
      excCancelled: exceptions.cancelled,
      excStartAt: exceptions.startAt,
      excEndAt: exceptions.endAt,
      excAllDay: exceptions.allDay,
      excVenue: exceptions.venue,
      excTown: exceptions.town,
      excOnlineOnly: exceptions.onlineOnly,
      excTitle: exceptions.title,
    })
    .from(attendees)
    .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
    .innerJoin(events, eq(submissions.eventId, events.id))
    .innerJoin(eventFamilies, eq(events.familyId, eventFamilies.id))
    .innerJoin(units, eq(events.unitId, units.id))
    .leftJoin(
      exceptions,
      and(
        eq(exceptions.eventId, submissions.eventId),
        eq(exceptions.occurrenceKey, submissions.occurrenceKey),
      ),
    )
    .where(eq(submissions.userId, authUser.id))
    .orderBy(desc(events.startAt));

  if (rows.length === 0) return c.json({ tickets: [] });

  const tickets: TicketSummary[] = await Promise.all(
    rows.map(async (r) => {
      const exc =
        r.excCancelled !== null
          ? {
              cancelled: r.excCancelled,
              startAt: r.excStartAt,
              endAt: r.excEndAt,
              allDay: r.excAllDay,
              venue: r.excVenue,
              town: r.excTown,
              onlineOnly: r.excOnlineOnly,
              title: r.excTitle,
            }
          : null;
      const resolved = resolveOccurrenceSnapshot(
        {
          title: r.eventTitle,
          startAt: r.startAt,
          endAt: r.endAt,
          allDay: r.allDay,
          venue: r.venue,
          town: r.town,
          onlineOnly: r.onlineOnly,
          recurrenceJson: r.recurrenceJson,
          status: r.eventStatus,
        },
        exc,
        r.occKey,
      );
      const exp = tokenExpirySeconds(resolved.endAt);
      const effStatus =
        r.eventStatus !== 'hidden' &&
        r.status === 'pending_payment' &&
        r.holdExpiresAt &&
        r.holdExpiresAt <= now
          ? 'expired'
          : (r.status as TicketSummary['status']);
      return {
        submissionId: r.subId,
        attendeeId: r.attId,
        number: r.number,
        paymentRef: r.paymentRef,
        isGroup: r.isGroup,
        eventId: r.eventId,
        familyId: r.familyId,
        code: r.code,
        slug: r.slug,
        eventTitle: resolved.title,
        eventStatus: (resolved.cancelled && r.eventStatus === 'published'
          ? 'cancelled'
          : r.eventStatus) as TicketSummary['eventStatus'],
        occurrenceKey: r.occKey,
        startAt: resolved.startAt,
        endAt: resolved.endAt,
        allDay: resolved.allDay,
        venue: resolved.venue,
        town: resolved.town,
        unitName: r.unitName,
        attendeeName: r.attName,
        gender: r.gender as TicketSummary['gender'],
        ageGroup: r.ageGroup as TicketSummary['ageGroup'],
        status: effStatus,
        attendeeCancelledAt: r.cancelledAt,
        feeKobo: r.feeKobo,
        totalDueKobo: r.totalDueKobo,
        holdExpiresAt: r.holdExpiresAt,
        viewToken: await signToken(
          { p: 'view', sid: r.subId, aid: r.attId, exp },
          c.env.TOKEN_SECRET,
        ),
        manageToken: await signToken({ p: 'manage', sid: r.subId, exp }, c.env.TOKEN_SECRET),
        lastCheckedAt: now,
      };
    }),
  );

  return c.json({ tickets });
});

activityRoutes.get('/me/alerts', requireAuth, async (c) => {
  const db = c.get('db');
  const authUser = c.get('user')!;
  const prof = await db.select().from(profiles).where(eq(profiles.userId, authUser.id)).get();
  const seenAt = prof?.alertsSeenAt ?? 0;

  const allUnits = (await db.select().from(units)) as unknown as Unit[];
  const feedUnitIds = Array.from(
    getDefaultFeedUnitIds(
      allUnits,
      prof?.districtId,
      prof?.churchId,
      authUser.assignments,
      false,
    ),
  );
  const isAdmin =
    authUser.isSuperAdmin || authUser.assignments.some((a) => a.role === 'mission_admin');

  // Build SQL audience filter with subqueries so user registrations, follows,
  // and leadership roles never grow bound parameter counts past D1's 100 limit.
  const baseAudienceClauses = [
    and(eq(notifications.audienceType, 'person'), eq(notifications.audienceId, authUser.id)),
    and(
      eq(notifications.audienceType, 'unit_leaders'),
      sql`${notifications.audienceId} IN (SELECT a.unit_id FROM assignments a WHERE a.user_id = ${authUser.id})`,
    ),
    and(
      eq(notifications.audienceType, 'event_date'),
      sql`${notifications.audienceId} IN (SELECT s.event_id || ':' || s.occurrence_key FROM submissions s WHERE s.user_id = ${authUser.id} AND s.status IN ('pending_payment', 'proof_submitted', 'confirmed'))`,
    ),
    and(
      eq(notifications.audienceType, 'event_date'),
      sql`(
        instr(${notifications.audienceId}, ':') > 1
        AND substr(${notifications.audienceId}, 1, instr(${notifications.audienceId}, ':') - 1) IN (
          SELECT e.id FROM events e
          INNER JOIN follows f ON f.family_id = e.family_id
          WHERE f.user_id = ${authUser.id}
        )
      )`,
    ),
  ];
  if (isAdmin) {
    baseAudienceClauses.push(eq(notifications.audienceType, 'mission_admins'));
  }

  const feedChunks = chunkArray(feedUnitIds);
  let visible: Array<typeof notifications.$inferSelect>;

  if (feedChunks.length <= 1) {
    const audienceClauses = [...baseAudienceClauses];
    const firstChunk = feedChunks[0];
    if (firstChunk && firstChunk.length > 0) {
      audienceClauses.push(
        and(
          eq(notifications.audienceType, 'unit_feed'),
          inArray(notifications.audienceId, firstChunk),
        ),
      );
    }
    visible = await db
      .select()
      .from(notifications)
      .where(sql`(${sql.join(audienceClauses, sql` OR `)})`)
      .orderBy(desc(notifications.createdAt))
      .limit(60);
  } else {
    const merged = new Map<string, typeof notifications.$inferSelect>();
    const baseRows = await db
      .select()
      .from(notifications)
      .where(sql`(${sql.join(baseAudienceClauses, sql` OR `)})`)
      .orderBy(desc(notifications.createdAt))
      .limit(60);
    for (const row of baseRows) merged.set(row.id, row);

    for (const chunk of feedChunks) {
      const rows = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.audienceType, 'unit_feed'),
            inArray(notifications.audienceId, chunk),
          ),
        )
        .orderBy(desc(notifications.createdAt))
        .limit(60);
      for (const row of rows) merged.set(row.id, row);
    }

    visible = Array.from(merged.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60);
  }

  if (c.req.query('markSeen') === '1') {
    await db
      .update(profiles)
      .set({ alertsSeenAt: Date.now(), updatedAt: Date.now() })
      .where(eq(profiles.userId, authUser.id));
  }

  return c.json({
    unreadCount: visible.filter((n) => n.createdAt > seenAt).length,
    alerts: visible.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link,
      createdAt: n.createdAt,
      unread: n.createdAt > seenAt,
    })),
  });
});