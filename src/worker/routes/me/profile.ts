import { and, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { CONSENT_VERSION } from '../../../shared/constants';
import { normalizeNigerianPhone } from '../../../shared/format';
import { notificationPrefsSchema, profileWriteSchema } from '../../../shared/schemas';
import { jsonError, requireAuth, type AppEnv } from '../../auth/middleware';
import {
  assignments,
  attendees,
  events,
  exceptions,
  follows,
  profiles,
  pushSubscriptions,
  submissions,
  units,
  user as userTable,
} from '../../db/schema';
import { resolveOccurrenceSnapshot } from '../../services/events';

type AppDb = AppEnv['Variables']['db'];

export const profileRoutes = new Hono<AppEnv>();

async function loadUserSubmissionsWithResolved(db: AppDb, userId: string, liveOnly: boolean) {
  const subs = await db
    .select({
      id: submissions.id,
      eventId: submissions.eventId,
      occurrenceKey: submissions.occurrenceKey,
      paymentRef: submissions.paymentRef,
      isGroup: submissions.isGroup,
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
    .where(
      liveOnly
        ? and(
            eq(submissions.userId, userId),
            sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
          )
        : eq(submissions.userId, userId),
    );

  if (subs.length === 0) return [];

  const excRows = await db
    .select()
    .from(exceptions)
    .where(
      liveOnly
        ? sql`EXISTS (
            SELECT 1 FROM submissions s
            WHERE s.user_id = ${userId}
              AND s.status IN ('pending_payment', 'proof_submitted', 'confirmed')
              AND s.event_id = ${exceptions.eventId}
              AND s.occurrence_key = ${exceptions.occurrenceKey}
          )`
        : sql`EXISTS (
            SELECT 1 FROM submissions s
            WHERE s.user_id = ${userId}
              AND s.event_id = ${exceptions.eventId}
              AND s.occurrence_key = ${exceptions.occurrenceKey}
          )`,
    );
  const excMap = new Map(excRows.map((e) => [`${e.eventId}:${e.occurrenceKey}`, e]));

  return subs.map((s) => ({
    ...s,
    resolved: resolveOccurrenceSnapshot(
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
      excMap.get(`${s.eventId}:${s.occurrenceKey}`),
      s.occurrenceKey,
    ),
  }));
}

profileRoutes.get('/me', requireAuth, async (c) => {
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

profileRoutes.patch('/me', requireAuth, async (c) => {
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
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      parsed.issues[0]?.message || 'Check your profile details.',
    );
  }

  const phone = normalizeNigerianPhone(parsed.output.phone);
  if (!phone) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter a valid Nigerian phone number.', {
      phone: 'Enter a valid phone number.',
    });
  }

  const district = await db
    .select({ id: units.id, level: units.level, active: units.active })
    .from(units)
    .where(eq(units.id, parsed.output.districtId))
    .get();
  if (!district || !district.active || district.level !== 'district') {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Choose an active district.', {
      districtId: 'Choose an active district.',
    });
  }

  let validatedChurchId: string | null = null;
  let validatedChurchOther: string | null = parsed.output.churchOther;
  if (parsed.output.churchId) {
    const church = await db
      .select({
        id: units.id,
        level: units.level,
        parentId: units.parentId,
        active: units.active,
      })
      .from(units)
      .where(eq(units.id, parsed.output.churchId))
      .get();
    if (!church || !church.active || church.level !== 'church' || church.parentId !== district.id) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Choose an active church in the selected district.',
        { churchId: 'Choose an active church in the selected district.' },
      );
    }
    validatedChurchId = church.id;
    validatedChurchOther = null;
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
      districtId: district.id,
      churchId: validatedChurchId,
      churchOther: validatedChurchOther,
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
        districtId: district.id,
        churchId: validatedChurchId,
        churchOther: validatedChurchOther,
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
profileRoutes.get('/me/delete-preview', requireAuth, async (c) => {
  const db = c.get('db');
  const authUser = c.get('user')!;
  const now = Date.now();

  const liveSubs = await loadUserSubmissionsWithResolved(db, authUser.id, true);
  const futureRegs = liveSubs
    .filter((s) => s.resolved.startAt > now)
    .map((s) => ({
      id: s.id,
      paymentRef: s.paymentRef,
      eventTitle: s.resolved.title,
      startAt: s.resolved.startAt,
      isGroup: s.isGroup,
      status: s.status,
    }));

  return c.json({
    futureRegistrations: futureRegs,
    roleCount: authUser.assignments.length,
  });
});

// Delete account: cancel future registrations, anonymise past, remove roles, keep unit events
profileRoutes.delete('/me', requireAuth, async (c) => {
  const db = c.get('db');
  const authUser = c.get('user')!;
  const now = Date.now();

  const liveStatuses = ['pending_payment', 'proof_submitted', 'confirmed'];
  const userSubs = await loadUserSubmissionsWithResolved(db, authUser.id, false);
  for (const s of userSubs) {
    const isLive = liveStatuses.includes(s.status);
    if (s.resolved.startAt > now && isLive) {
      await db
        .update(submissions)
        .set({
          status: 'cancelled',
          userId: null,
          email: null,
          phone: null,
          senderName: sql<string | null>`CASE
            WHEN ${submissions.refundToArrange} = 1 OR (${submissions.status} IN ('confirmed', 'proof_submitted') AND ${submissions.feeKobo} > 0)
            THEN ${submissions.senderName}
            ELSE NULL
          END`,
          txRef: sql<string | null>`CASE
            WHEN ${submissions.refundToArrange} = 1 OR (${submissions.status} IN ('confirmed', 'proof_submitted') AND ${submissions.feeKobo} > 0)
            THEN ${submissions.txRef}
            ELSE NULL
          END`,
          refundToArrange: sql<boolean>`CASE
            WHEN ${submissions.refundToArrange} = 1 OR (${submissions.status} IN ('confirmed', 'proof_submitted') AND ${submissions.feeKobo} > 0)
            THEN 1
            ELSE 0
          END`,
          updatedAt: now,
        })
        .where(and(eq(submissions.id, s.id), inArray(submissions.status, liveStatuses)));
      await db
        .update(attendees)
        .set({
          cancelledAt: sql<number>`COALESCE(${attendees.cancelledAt}, ${now})`,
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
        .set({
          userId: null,
          email: null,
          phone: null,
          senderName: sql<string | null>`CASE
            WHEN ${submissions.refundToArrange} = 1 THEN ${submissions.senderName}
            ELSE NULL
          END`,
          updatedAt: now,
        })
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