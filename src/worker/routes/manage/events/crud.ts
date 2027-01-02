import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { formatLagosOccurrenceKey, slugify } from '../../../../shared/format';
import {
  canManageUnitEvents,
  canManageUnitRegistrations,
  isMissionAdmin,
} from '../../../../shared/permissions';
import { describeRule } from '../../../../shared/recurrence';
import { eventWriteSchema } from '../../../../shared/schemas';
import { jsonError, type AppEnv } from '../../../auth/middleware';
import { categories, events, eventFamilies } from '../../../db/schema';
import { randomId } from '../../../services/crypto';
import {
  loadEventsWithFamiliesAndExceptions,
  mapManagedEvent,
  mapPublicEvent,
} from '../../../services/events';
import { refreshCatalogue, wakeSender } from '../../../services/notify';
import {
  buildCancelAndNotifyEventStatements,
  buildEventBankChangedStatementsIfChanged,
  notifyEventScheduleChanged,
  notifyNewPublishedEvent,
  notifyOverlapLeaders,
} from '../event-notifications';
import {
  eventContentFields,
  extractValidationFields,
  getAllUnits,
  hasActiveLeader,
  loadEventWithUnit,
} from '../shared';
import {
  auditClashOverride,
  buildEventUpdateStatement,
  buildKeyRemapStatements,
  computeEffectiveSeriesEndDate,
  hasLocationOrScheduleChanged,
  insertEventFamilyWithRetry,
  planWholeSeriesScheduleMigration,
  validateEventDomain,
  validateFlyerKey,
} from './helpers';

export const eventCrudRoutes = new Hono<AppEnv>();

// Get single managed event
eventCrudRoutes.get('/events/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const loaded = await loadEventWithUnit(db, c.req.param('id'));
  if (!loaded) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  if (
    !canManageUnitEvents(user.assignments, user.isSuperAdmin, loaded.unit) &&
    !isMissionAdmin(user.assignments, user.isSuperAdmin)
  ) {
    return jsonError(c, 403, 'FORBIDDEN', 'You do not have access to this event.');
  }

  const rel = await loadEventsWithFamiliesAndExceptions(db, [loaded.ev]);
  const data = rel.get(loaded.ev.id);
  if (!data) return jsonError(c, 404, 'NOT_FOUND', 'Event family not found.');

  return c.json({ event: mapManagedEvent(loaded.ev, data.fam, data.excs) });
});

// Create event (draft or published)
eventCrudRoutes.post('/events', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const parsed = v.safeParse(eventWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      'Please check the event form.',
      extractValidationFields(parsed.issues),
    );
  }
  const input = parsed.output;

  const allUnits = await getAllUnits(db);
  const unit = allUnits.find((u) => u.id === input.unitId);
  if (!unit || !unit.active) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Select an active organising unit.');
  }
  if (!canManageUnitEvents(user.assignments, user.isSuperAdmin, unit)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You can only publish for units you lead.');
  }

  const category = await db
    .select({ id: categories.id, active: categories.active })
    .from(categories)
    .where(eq(categories.id, input.categoryId))
    .get();
  if (!category || !category.active) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Select an active category.', {
      categoryId: 'Select an active category.',
    });
  }

  const domain = validateEventDomain(input);
  if (!domain.ok) {
    return jsonError(c, 400, 'VALIDATION_ERROR', domain.message, domain.fields);
  }
  const { contactPhone, feeKobo } = domain;

  const flyerCheck = await validateFlyerKey(db, input.flyerKey);
  if (!flyerCheck.ok) {
    return jsonError(c, 400, 'VALIDATION_ERROR', flyerCheck.message, flyerCheck.fields);
  }

  const now = Date.now();
  const familyId = randomId('fam');
  const eventId = randomId('ev');
  const slug = slugify(input.title);
  const holdHours = feeKobo > 0 ? input.registration.holdHours : null;

  const code = await insertEventFamilyWithRetry(db, familyId, slug, now);
  if (!code) {
    return jsonError(c, 500, 'INTERNAL_ERROR', 'Could not create a unique event link. Try again.');
  }

  await db.insert(events).values({
    id: eventId,
    familyId,
    unitId: input.unitId,
    ...eventContentFields(input, contactPhone, feeKobo),
    timezone: input.timezone,
    seriesEndDate: computeEffectiveSeriesEndDate(
      input.recurrence,
      input.startAt,
      input.endAt,
      input.allDay,
    ),
    prevEventId: null,
    status: input.status,
    notifyMembers: input.notifyMembers,
    notifiedAt: input.status === 'published' && input.notifyMembers ? now : null,
    regHoldHours: holdHours,
    version: 1,
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
  });

  if (input.clashOverride && input.status === 'published') {
    await auditClashOverride(
      db,
      user,
      eventId,
      `Published "${input.title}" with clash warning acknowledged`,
    );
  }

  if (input.status === 'published') {
    const createdRow = await db.select().from(events).where(eq(events.id, eventId)).get();
    const famRow = await db.select().from(eventFamilies).where(eq(eventFamilies.id, familyId)).get();
    if (createdRow && famRow) {
      const pubEv = mapPublicEvent(createdRow, famRow, []);
      if (input.notifyMembers) {
        await notifyNewPublishedEvent(db, {
          unit,
          eventId,
          title: input.title,
          startAt: input.startAt,
          venue: input.onlineOnly ? 'Online' : input.venue,
          slug,
          code,
        });
      }
      c.executionCtx.waitUntil(
        (async () => {
          await notifyOverlapLeaders(c.env.DB, db, allUnits, pubEv);
          await refreshCatalogue(c.env.CATALOGUE);
          await wakeSender(c.env.SENDER);
        })(),
      );
    }
  }

  return c.json({ id: eventId, code, slug }, 201);
});

// Update event (optimistic concurrency + series key migration + notifications)
eventCrudRoutes.put('/events/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');

  const existing = await db.select().from(events).where(eq(events.id, id)).get();
  if (!existing) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const allUnits = await getAllUnits(db);
  const unit = allUnits.find((u) => u.id === existing.unitId);
  if (!unit || !canManageUnitEvents(user.assignments, user.isSuperAdmin, unit)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot edit this event.');
  }
  if (existing.status === 'cancelled') {
    return jsonError(c, 409, 'CONFLICT', 'A cancelled event cannot be edited.');
  }
  const wasPublishedLike =
    existing.status === 'published' ||
    (existing.status === 'hidden' && existing.preHideStatus === 'published');
  if (!existing.recurrenceJson && existing.endAt < Date.now() && wasPublishedLike) {
    return jsonError(c, 409, 'CONFLICT', 'Past events are read-only.');
  }

  const parsed = v.safeParse(eventWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      parsed.issues[0]?.message || 'Check your inputs.',
      extractValidationFields(parsed.issues),
    );
  }
  const input = parsed.output;

  if (input.version !== undefined && input.version !== existing.version) {
    return jsonError(
      c,
      409,
      'STALE_VERSION',
      'This event was changed by someone else. Reload and try again.',
    );
  }

  // Published (or hidden-published) events cannot be reverted to draft (cancel or hide instead)
  if (wasPublishedLike && input.status === 'draft') {
    return jsonError(
      c,
      409,
      'CONFLICT',
      'Published events cannot be moved back to draft. Cancel or hide instead.',
    );
  }

  // Published (or hidden-published) one-off cannot become a series, or series a one-off
  if (wasPublishedLike) {
    const wasSeries = existing.recurrenceJson !== null;
    const isSeries = input.recurrence !== null;
    if (wasSeries !== isSeries) {
      return jsonError(
        c,
        409,
        'CONFLICT',
        'A published one-off cannot become a series, and a series cannot become a one-off.',
      );
    }
  }

  const category = await db
    .select({ id: categories.id, active: categories.active })
    .from(categories)
    .where(eq(categories.id, input.categoryId))
    .get();
  if (!category || (!category.active && input.categoryId !== existing.categoryId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Select an active category.', {
      categoryId: 'Select an active category.',
    });
  }

  const domain = validateEventDomain(input);
  if (!domain.ok) {
    return jsonError(c, 400, 'VALIDATION_ERROR', domain.message, domain.fields);
  }
  const { contactPhone, feeKobo } = domain;

  const flyerCheck = await validateFlyerKey(db, input.flyerKey, existing.flyerKey);
  if (!flyerCheck.ok) {
    return jsonError(c, 400, 'VALIDATION_ERROR', flyerCheck.message, flyerCheck.fields);
  }

  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.id, existing.familyId))
    .get();

  const now = Date.now();

  const nextRecurrenceJson = input.recurrence ? JSON.stringify(input.recurrence) : null;
  const { scheduleChanged, dateOrVenueChanged } = hasLocationOrScheduleChanged(
    existing,
    input,
    nextRecurrenceJson,
  );
  const firstPublish = existing.status === 'draft' && input.status === 'published';
  const nextSeriesEndDate = computeEffectiveSeriesEndDate(
    input.recurrence,
    input.startAt,
    input.endAt,
    input.allDay,
    existing.seriesEndDate,
  );

  // Verify and plan occurrenceKey migration for whole-series schedule edits
  let subKeyMap: Record<string, string> = {};
  let excKeyMap: Record<string, string> = {};
  let liveGuard: { minDateKey: string; validDateMapJson: string } | undefined;
  if (
    fam &&
    existing.status !== 'draft' &&
    existing.recurrenceJson !== null &&
    nextRecurrenceJson !== null &&
    scheduleChanged
  ) {
    const plan = await planWholeSeriesScheduleMigration(db, {
      existing,
      fam,
      candidateStartAt: input.startAt,
      candidateEndAt: input.endAt,
      candidateAllDay: input.allDay,
      candidateRecurrenceJson: nextRecurrenceJson,
      now,
    });
    if (!plan.ok) {
      return jsonError(c, 409, 'CONFLICT', plan.message);
    }
    subKeyMap = plan.subKeyMap;
    excKeyMap = plan.excKeyMap;
    if (plan.validDateMapJson !== '{}') {
      liveGuard = {
        minDateKey: plan.minDateKey,
        validDateMapJson: plan.validDateMapJson,
      };
    }
  }

  const nextVersion = existing.version + 1;
  const rawDb = c.env.DB;
  const batchStmts: D1PreparedStatement[] = [
    buildEventUpdateStatement(rawDb, {
      id,
      expectedVersion: existing.version,
      input,
      contactPhone,
      feeKobo,
      timezone: input.timezone,
      status: existing.status === 'hidden' ? 'hidden' : input.status,
      notifiedAt: existing.notifiedAt ?? (firstPublish && input.notifyMembers ? now : null),
      seriesEndDate: nextSeriesEndDate,
      liveGuard,
      now,
    }),
    ...buildKeyRemapStatements(rawDb, {
      eventId: id,
      subKeyMap,
      excKeyMap,
      updatedAt: now,
      guardVersion: nextVersion,
    }),
    ...buildEventBankChangedStatementsIfChanged(rawDb, {
      existing,
      nextBank: input.bank,
      actor: user,
      unit,
      eventId: id,
      title: input.title,
      now,
      guardVersion: nextVersion,
    }),
  ];

  if (input.clashOverride && input.status === 'published') {
    batchStmts.push(
      rawDb
        .prepare(
          `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
           SELECT ?, ?, ?, 'clash_override', 'event', ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM events WHERE id = ? AND version = ? AND updated_at = ?
           )`,
        )
        .bind(
          randomId('aud'),
          user.id,
          user.email,
          id,
          `Updated "${input.title}" with clash warning acknowledged`,
          now,
          id,
          nextVersion,
          now,
        ),
    );
  }

  const [updateResult] = await rawDb.batch(batchStmts);
  if (!updateResult?.meta?.changes || updateResult.meta.changes === 0) {
    return jsonError(
      c,
      409,
      'STALE_VERSION',
      'This event was changed by someone else. Reload and try again.',
    );
  }

  if (firstPublish && fam && input.notifyMembers) {
    await notifyNewPublishedEvent(db, {
      unit,
      eventId: id,
      title: input.title,
      startAt: input.startAt,
      venue: input.onlineOnly ? 'Online' : input.venue,
      slug: fam.slug,
      code: fam.code,
    });
  } else if (existing.status === 'published' && dateOrVenueChanged && fam) {
    await notifyEventScheduleChanged(rawDb, {
      eventId: id,
      fam,
      isSeries: existing.recurrenceJson !== null,
      title: input.title,
      startAt: input.startAt,
      allDay: input.allDay,
      venue: input.onlineOnly ? 'Online' : input.venue,
      origin: c.get('origin'),
      now,
      scheduleNote: input.recurrence ? describeRule(input.recurrence, input.startAt) : undefined,
      cutoffOccurrenceKey:
        existing.recurrenceJson !== null ? formatLagosOccurrenceKey(now) : undefined,
    });
  }

  c.executionCtx.waitUntil(
    (async () => {
      if ((firstPublish || (existing.status === 'published' && scheduleChanged)) && fam) {
        const updatedRow = await db.select().from(events).where(eq(events.id, id)).get();
        if (updatedRow) {
          await notifyOverlapLeaders(rawDb, db, allUnits, mapPublicEvent(updatedRow, fam, []));
        }
      }
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );

  return c.json({ ok: true, version: nextVersion });
});

// Delete draft only (published cannot be deleted)
eventCrudRoutes.delete('/events/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const existing = await db.select().from(events).where(eq(events.id, id)).get();
  if (!existing) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const allUnits = await getAllUnits(db);
  const unit = allUnits.find((u) => u.id === existing.unitId);
  if (!unit || !canManageUnitEvents(user.assignments, user.isSuperAdmin, unit)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot delete this event.');
  }
  if (existing.status !== 'draft') {
    return jsonError(c, 409, 'CONFLICT', 'Published events cannot be deleted. Cancel instead.');
  }

  await db.delete(events).where(eq(events.id, id));
  return c.json({ ok: true });
});

// Cancel whole event (irreversible, atomic batch, notifies registrants via queued emails/alerts)
eventCrudRoutes.post('/events/:id/cancel', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as { reason?: string };

  const loaded = await loadEventWithUnit(db, id);
  if (!loaded) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  const { ev: existing, unit } = loaded;

  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot cancel this event.');
  }

  if (existing.status !== 'published') {
    return jsonError(c, 409, 'CONFLICT', 'Only published events can be cancelled.');
  }

  const now = Date.now();
  if (!existing.recurrenceJson && existing.endAt <= now) {
    return jsonError(c, 409, 'CONFLICT', 'Ended events cannot be cancelled.');
  }

  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.id, existing.familyId))
    .get();

  const nextVersion = existing.version + 1;
  const reason = (body.reason ?? '').trim().slice(0, 300) || 'Cancelled by organiser';

  const [cancelRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE events
       SET status = 'cancelled', cancelled_reason = ?, pre_hide_status = NULL, version = version + 1, updated_at = ?
       WHERE id = ? AND status = 'published'`,
    ).bind(reason, now, id),
    ...buildCancelAndNotifyEventStatements(c.env.DB, {
      eventId: id,
      fam,
      eventTitle: existing.title,
      reason,
      now,
      guardVersion: nextVersion,
      isSeries: existing.recurrenceJson !== null,
      cutoffOccurrenceKey: formatLagosOccurrenceKey(now),
    }),
    c.env.DB.prepare(
      `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
       SELECT ?, ?, ?, 'event_cancelled', 'event', ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM events
         WHERE id = ? AND status = 'cancelled' AND version = ? AND updated_at = ?
       )`,
    ).bind(
      randomId('aud'),
      user.id,
      user.email,
      id,
      `${existing.title}: ${reason}`.slice(0, 1000),
      now,
      id,
      nextVersion,
      now,
    ),
  ]);

  if (!cancelRes?.meta?.changes || cancelRes.meta.changes === 0) {
    return jsonError(
      c,
      409,
      'CONFLICT',
      'Only published events can be cancelled, or this event was just changed. Reload and try again.',
    );
  }

  c.executionCtx.waitUntil(
    (async () => {
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );

  return c.json({ ok: true });
});