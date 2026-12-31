import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { CONSENT_VERSION } from '../../shared/constants';
import { normalizeNigerianPhone } from '../../shared/format';
import { getDefaultFeedUnitIds } from '../../shared/permissions';
import {
  followSchema,
  notificationPrefsSchema,
  profileWriteSchema,
  pushSubSchema,
} from '../../shared/schemas';
import type { TicketSummary, Unit } from '../../shared/types';
import { jsonError, requireAuth, type AppEnv } from '../auth/middleware';
import { chunkArray } from '../db';
import {
  assignments,
  attendees,
  events,
  eventFamilies,
  exceptions,
  follows,
  invitations,
  notifications,
  profiles,
  pushSubscriptions,
  submissions,
  units,
  user as userTable,
} from '../db/schema';
import { writeAudit } from '../services/audit';
import { randomId } from '../services/crypto';
import { resolveOccurrenceSnapshot } from '../services/events';
import { signToken, tokenExpirySeconds } from '../services/tokens';

export const meRoutes = new Hono<AppEnv>();

meRoutes.get('/me', requireAuth, async (c) => {
  const db = c.get('db');
  const authUser = c.get('user')!;
  const prof = await db.select().from(profiles).where(eq(profiles.userId, authUser.id)).get();

  return c.json({
    userId: authUser.id,
    email: authUser.email,
    fullName: prof?.fullName || authUser.name || '',
    phone: prof?.phone || '',
    districtId: prof?.districtId || '',
    churchId: prof?.churchId ?? null,
    churchOther: prof?.churchOther ?? null,
    consentVersion: prof?.consentVersion || '',
    consentedAt: prof?.consentedAt ?? 0,
    alertsSeenAt: prof?.alertsSeenAt ?? 0,
    preferences: {
      reminders: prof?.prefReminders ?? true,
      newEvents: prof?.prefNewEvents ?? true,
      changes: prof?.prefChanges ?? true,
      payments: prof?.prefPayments ?? true,
    },
    profileComplete: Boolean(prof?.adultConfirmed && prof?.districtId && prof?.consentVersion),
    isSuperAdmin: authUser.isSuperAdmin,
    assignments: authUser.assignments,
  });
});

meRoutes.patch('/me', requireAuth, async (c) => {
  const db = c.get('db');
  const authUser = c.get('user')!;
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid JSON body.');
  }

  // Handle preferences-only update
  const prefParse = v.safeParse(notificationPrefsSchema, raw);
  if (prefParse.success && !('fullName' in (raw as Record<string, unknown>))) {
    await db
      .update(profiles)
      .set({
        prefReminders: prefParse.output.reminders,
        prefNewEvents: prefParse.output.newEvents,
        prefChanges: prefParse.output.changes,
        prefPayments: prefParse.output.payments,
        updatedAt: Date.now(),
      })
      .where(eq(profiles.userId, authUser.id));
    return c.json({ ok: true });
  }

  const parsed = v.safeParse(profileWriteSchema, raw);
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check your profile details.');
  }

  const phone = normalizeNigerianPhone(parsed.output.phone);
  if (!phone) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter a valid Nigerian phone number.', {
      phone: 'Enter a valid phone number.',
    });
  }

  const existing = await db.select().from(profiles).where(eq(profiles.userId, authUser.id)).get();
  const isFirstComplete = !existing?.adultConfirmed || !existing?.consentVersion;
  if (isFirstComplete) {
    if (!parsed.output.adultConfirmed) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Accounts are for people aged 18 and over.');
    }
    if (!parsed.output.privacyConsent) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Tick the privacy consent box to continue.');
    }
  }

  const now = Date.now();
  await db
    .insert(profiles)
    .values({
      userId: authUser.id,
      fullName: parsed.output.fullName,
      phone,
      districtId: parsed.output.districtId,
      churchId: parsed.output.churchId,
      churchOther: parsed.output.churchOther,
      adultConfirmed: true,
      consentVersion: CONSENT_VERSION,
      consentedAt: existing?.consentedAt || now,
      alertsSeenAt: existing?.alertsSeenAt || now,
      prefReminders: existing?.prefReminders ?? true,
      prefNewEvents: existing?.prefNewEvents ?? true,
      prefChanges: existing?.prefChanges ?? true,
      prefPayments: existing?.prefPayments ?? true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: profiles.userId,
      set: {
        fullName: parsed.output.fullName,
        phone,
        districtId: parsed.output.districtId,
        churchId: parsed.output.churchId,
        churchOther: parsed.output.churchOther,
        adultConfirmed: true,
        consentVersion: CONSENT_VERSION,
        consentedAt: existing?.consentedAt || now,
        updatedAt: now,
      },
    });

  await db
    .update(userTable)
    .set({ name: parsed.output.fullName, updatedAt: new Date(now) })
    .where(eq(userTable.id, authUser.id));

  return c.json({ ok: true });
});

// Preview what will be cancelled if account is deleted
meRoutes.get('/me/delete-preview', requireAuth, async (c) => {
  const db = c.get('db');
  const authUser = c.get('user')!;
  const now = Date.now();

  const liveSubs = await db
    .select({
      id: submissions.id,
      eventId: submissions.eventId,
      occurrenceKey: submissions.occurrenceKey,
      paymentRef: submissions.paymentRef,
      eventTitle: events.title,
      startAt: events.startAt,
      endAt: events.endAt,
      allDay: events.allDay,
      venue: events.venue,
      town: events.town,
      onlineOnly: events.onlineOnly,
      recurrenceJson: events.recurrenceJson,
      eventStatus: events.status,
      isGroup: submissions.isGroup,
      status: submissions.status,
    })
    .from(submissions)
    .innerJoin(events, eq(submissions.eventId, events.id))
    .where(
      and(
        eq(submissions.userId, authUser.id),
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  const excRows =
    liveSubs.length > 0
      ? await db
          .select()
          .from(exceptions)
          .where(
            sql`EXISTS (
              SELECT 1 FROM submissions s
              WHERE s.user_id = ${authUser.id}
                AND s.status IN ('pending_payment', 'proof_submitted', 'confirmed')
                AND s.event_id = ${exceptions.eventId}
                AND s.occurrence_key = ${exceptions.occurrenceKey}
            )`,
          )
      : [];
  const excMap = new Map(excRows.map((e) => [`${e.eventId}:${e.occurrenceKey}`, e]));

  const futureRegs = liveSubs
    .map((s) => {
      const exc = excMap.get(`${s.eventId}:${s.occurrenceKey}`);
      const resolved = resolveOccurrenceSnapshot(
        {
          title: s.eventTitle,
          startAt: s.startAt,
          endAt: s.endAt,
          allDay: s.allDay,
          venue: s.venue,
          town: s.town,
          onlineOnly: s.onlineOnly,
          recurrenceJson: s.recurrenceJson,
          status: s.eventStatus,
        },
        exc,
        s.occurrenceKey,
      );
      return {
        id: s.id,
        paymentRef: s.paymentRef,
        eventTitle: resolved.title,
        startAt: resolved.startAt,
        isGroup: s.isGroup,
        status: s.status,
      };
    })
    .filter((r) => r.startAt > now);

  return c.json({
    futureRegistrations: futureRegs,
    roleCount: authUser.assignments.length,
  });
});

// Delete account: cancel future registrations, anonymise past, remove roles, keep unit events
meRoutes.delete('/me', requireAuth, async (c) => {
  const db = c.get('db');
  const authUser = c.get('user')!;
  const now = Date.now();

  const userSubs = await db
    .select({
      id: submissions.id,
      eventId: submissions.eventId,
      occurrenceKey: submissions.occurrenceKey,
      status: submissions.status,
      feeKobo: submissions.feeKobo,
      eventTitle: events.title,
      startAt: events.startAt,
      endAt: events.endAt,
      allDay: events.allDay,
      venue: events.venue,
      town: events.town,
      onlineOnly: events.onlineOnly,
      recurrenceJson: events.recurrenceJson,
      eventStatus: events.status,
    })
    .from(submissions)
    .innerJoin(events, eq(submissions.eventId, events.id))
    .where(eq(submissions.userId, authUser.id));

  const excRows =
    userSubs.length > 0
      ? await db
          .select()
          .from(exceptions)
          .where(
            sql`EXISTS (
              SELECT 1 FROM submissions s
              WHERE s.user_id = ${authUser.id}
                AND s.event_id = ${exceptions.eventId}
                AND s.occurrence_key = ${exceptions.occurrenceKey}
            )`,
          )
      : [];
  const excMap = new Map(excRows.map((e) => [`${e.eventId}:${e.occurrenceKey}`, e]));

  for (const s of userSubs) {
    const exc = excMap.get(`${s.eventId}:${s.occurrenceKey}`);
    const resolved = resolveOccurrenceSnapshot(
      {
        title: s.eventTitle,
        startAt: s.startAt,
        endAt: s.endAt,
        allDay: s.allDay,
        venue: s.venue,
        town: s.town,
        onlineOnly: s.onlineOnly,
        recurrenceJson: s.recurrenceJson,
        status: s.eventStatus,
      },
      exc,
      s.occurrenceKey,
    );
    if (resolved.startAt > now) {
      await db
        .update(submissions)
        .set({
          status: 'cancelled',
          userId: null,
          email: null,
          phone: null,
          refundToArrange: s.status === 'confirmed' && s.feeKobo > 0,
          updatedAt: now,
        })
        .where(eq(submissions.id, s.id));
      await db
        .update(attendees)
        .set({
          cancelledAt: now,
          name: 'Deleted Account',
          normalisedName: 'deleted account',
          phone: null,
          guardianName: null,
          guardianPhone: null,
          anonymisedAt: now,
          updatedAt: now,
        })
        .where(eq(attendees.submissionId, s.id));
    } else {
      await db
        .update(submissions)
        .set({ userId: null, email: null, phone: null, senderName: null, updatedAt: now })
        .where(eq(submissions.id, s.id));
      await db
        .update(attendees)
        .set({
          name: 'Anonymised',
          normalisedName: 'anonymised',
          phone: null,
          guardianName: null,
          guardianPhone: null,
          anonymisedAt: now,
          updatedAt: now,
        })
        .where(eq(attendees.submissionId, s.id));
    }
  }

  await db.delete(assignments).where(eq(assignments.userId, authUser.id));
  await db.delete(follows).where(eq(follows.userId, authUser.id));
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, authUser.id));
  await db.delete(userTable).where(eq(userTable.id, authUser.id));

  return c.json({ ok: true });
});

meRoutes.get('/me/tickets', requireAuth, async (c) => {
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
        r.status === 'pending_payment' && r.holdExpiresAt && r.holdExpiresAt <= now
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
        viewToken: await signToken({ p: 'view', sid: r.subId, aid: r.attId, exp }, c.env.TOKEN_SECRET),
        manageToken: await signToken({ p: 'manage', sid: r.subId, exp }, c.env.TOKEN_SECRET),
        lastCheckedAt: now,
      };
    }),
  );

  return c.json({ tickets });
});

meRoutes.get('/me/alerts', requireAuth, async (c) => {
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
      sql`${notifications.audienceId} IN (SELECT s.event_id || ':' || s.occurrence_key FROM submissions s WHERE s.user_id = ${authUser.id})`,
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

meRoutes.get('/follows', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const deviceId = c.req.query('deviceId') || '';

  if (!user && !deviceId) return c.json({ familyIds: [] });

  const rows = user
    ? await db.select({ familyId: follows.familyId }).from(follows).where(eq(follows.userId, user.id))
    : await db.select({ familyId: follows.familyId }).from(follows).where(eq(follows.deviceId, deviceId));

  return c.json({ familyIds: Array.from(new Set(rows.map((r) => r.familyId))) });
});

meRoutes.post('/follows', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const parsed = v.safeParse(followSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid follow request.');

  const { familyId, deviceId } = parsed.output;
  if (!user && !deviceId) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Sign in or enable notifications on this device.');
  }

  const existing = user
    ? await db
        .select()
        .from(follows)
        .where(and(eq(follows.familyId, familyId), eq(follows.userId, user.id)))
        .get()
    : await db
        .select()
        .from(follows)
        .where(and(eq(follows.familyId, familyId), eq(follows.deviceId, deviceId!)))
        .get();

  if (!existing) {
    await db.insert(follows).values({
      id: randomId('fol'),
      familyId,
      userId: user?.id ?? null,
      deviceId: user ? null : deviceId ?? null,
      createdAt: Date.now(),
    });
  }
  return c.json({ ok: true });
});

meRoutes.delete('/follows', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const familyId = c.req.query('familyId') || '';
  const deviceId = c.req.query('deviceId') || '';
  if (!familyId) return jsonError(c, 400, 'VALIDATION_ERROR', 'Missing event id.');

  if (user) {
    await db
      .delete(follows)
      .where(and(eq(follows.familyId, familyId), eq(follows.userId, user.id)));
  } else if (deviceId) {
    await db
      .delete(follows)
      .where(and(eq(follows.familyId, familyId), eq(follows.deviceId, deviceId)));
  }
  return c.json({ ok: true });
});

meRoutes.post('/push-subscriptions', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const parsed = v.safeParse(pushSubSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid push subscription.');

  const now = Date.now();
  await db
    .insert(pushSubscriptions)
    .values({
      id: randomId('ps'),
      endpoint: parsed.output.endpoint,
      p256dh: parsed.output.keys.p256dh,
      auth: parsed.output.keys.auth,
      userId: user?.id ?? null,
      deviceId: parsed.output.deviceId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        p256dh: parsed.output.keys.p256dh,
        auth: parsed.output.keys.auth,
        userId: user?.id ?? null,
        deviceId: parsed.output.deviceId ?? null,
        updatedAt: now,
      },
    });
  return c.json({ ok: true });
});

meRoutes.delete('/push-subscriptions', async (c) => {
  const db = c.get('db');
  const endpoint = c.req.query('endpoint') || '';
  if (!endpoint) return jsonError(c, 400, 'VALIDATION_ERROR', 'Missing endpoint.');
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  return c.json({ ok: true });
});

meRoutes.post('/invitations/:token/accept', requireAuth, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const token = c.req.param('token');
  const now = Date.now();

  const inv = await db.select().from(invitations).where(eq(invitations.token, token)).get();
  if (!inv || inv.acceptedAt || inv.expiresAt < now) {
    return jsonError(c, 404, 'NOT_FOUND', 'This invitation is invalid or has expired.');
  }
  if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
    return jsonError(c, 403, 'FORBIDDEN', 'This invitation was sent to a different email address.');
  }

  const existingRole = await db
    .select()
    .from(assignments)
    .where(
      and(
        eq(assignments.userId, user.id),
        eq(assignments.unitId, inv.unitId),
        eq(assignments.role, inv.role),
      ),
    )
    .get();

  if (!existingRole) {
    await db.insert(assignments).values({
      id: randomId('asg'),
      unitId: inv.unitId,
      userId: user.id,
      role: inv.role,
      title: inv.title,
      createdBy: inv.createdBy,
      createdAt: now,
      updatedAt: now,
    });
  }

  await db
    .update(invitations)
    .set({ acceptedAt: now, updatedAt: now })
    .where(eq(invitations.id, inv.id));

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'invitation_accepted',
    targetType: 'assignment',
    targetId: inv.unitId,
    details: `Accepted ${inv.role} invitation`,
  });

  return c.json({ ok: true });
});