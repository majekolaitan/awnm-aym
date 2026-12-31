import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { DEFAULT_HOLD_HOURS } from '../../../../shared/constants';
import { normalizeNigerianPhone, slugify } from '../../../../shared/format';
import {
  canManageUnitEvents,
  canManageUnitRegistrations,
  isMissionAdmin,
} from '../../../../shared/permissions';
import { eventWriteSchema } from '../../../../shared/schemas';
import { jsonError, type AppEnv } from '../../../auth/middleware';
import { events, eventFamilies } from '../../../db/schema';
import { randomId } from '../../../services/crypto';
import {
  loadEventsWithFamiliesAndExceptions,
  mapManagedEvent,
  mapPublicEvent,
} from '../../../services/events';
import { refreshCatalogue, wakeSender } from '../../../services/notify';
import {
  buildCancelAndNotifyEventStatements,
  notifyEventBankChanged,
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
  validateRegistrationWindow,
} from '../shared';
import {
  auditClashOverride,
  insertEventFamilyWithRetry,
  validateNewEventDomain,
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

  const domain = validateNewEventDomain(input);
  if (!domain.ok) {
    return jsonError(c, 400, 'VALIDATION_ERROR', domain.message);
  }
  const { contactPhone, feeKobo } = domain;

  const now = Date.now();
  const familyId = randomId('fam');
  const eventId = randomId('ev');
  const slug = slugify(input.title);
  const holdHours =
    feeKobo > 0
      ? input.registration.holdHours ?? (input.registration.capacity ? DEFAULT_HOLD_HOURS : null)
      : null;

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
    seriesEndDate: null,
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
          venue: input.venue,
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

// Update event (optimistic concurrency + change notifications + bank change notifications)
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
  if (!existing.recurrenceJson && existing.endAt < Date.now() && existing.status === 'published') {
    return jsonError(c, 409, 'CONFLICT', 'Past events are read-only.');
  }

  const parsed = v.safeParse(eventWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check your inputs.');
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

  // Published one-off cannot become a series, or series a one-off
  if (existing.status === 'published') {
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

  const contactPhone = normalizeNigerianPhone(input.contactPhone);
  if (!contactPhone) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter a valid contact phone number.');
  }
  const regWindowErr = validateRegistrationWindow(input);
  if (regWindowErr) {
    return jsonError(c, 400, 'VALIDATION_ERROR', regWindowErr);
  }

  const now = Date.now();
  const feeKobo = input.registration.feeNaira * 100;
  const dateOrVenueChanged =
    existing.startAt !== input.startAt ||
    existing.endAt !== input.endAt ||
    existing.venue !== (input.onlineOnly ? '' : input.venue);
  const scheduleChanged =
    existing.startAt !== input.startAt ||
    existing.endAt !== input.endAt ||
    existing.recurrenceJson !== (input.recurrence ? JSON.stringify(input.recurrence) : null);
  const bankChanged =
    existing.bankAccountNumber !== (input.bank?.accountNumber ?? null) ||
    existing.bankName !== (input.bank?.bankName ?? null) ||
    existing.bankAccountName !== (input.bank?.accountName ?? null);
  const firstPublish = existing.status === 'draft' && input.status === 'published';

  await db
    .update(events)
    .set({
      ...eventContentFields(input, contactPhone, feeKobo),
      timezone: input.timezone,
      status: existing.status === 'hidden' ? 'hidden' : input.status,
      notifyMembers: input.notifyMembers,
      notifiedAt: existing.notifiedAt ?? (firstPublish && input.notifyMembers ? now : null),
      regHoldHours: feeKobo > 0 ? input.registration.holdHours : null,
      version: existing.version + 1,
      updatedAt: now,
    })
    .where(and(eq(events.id, id), eq(events.version, existing.version)));

  const fam = await db
    .select()
    .from(eventFamilies)
    .where(eq(eventFamilies.id, existing.familyId))
    .get();

  if (input.clashOverride && input.status === 'published') {
    await auditClashOverride(
      db,
      user,
      id,
      `Updated "${input.title}" with clash warning acknowledged`,
    );
  }

  if (bankChanged && existing.status === 'published') {
    await notifyEventBankChanged(c.env.DB, {
      actor: user,
      unit,
      eventId: id,
      title: input.title,
      now,
    });
  }

  if (existing.status === 'published' && dateOrVenueChanged && fam) {
    await notifyEventScheduleChanged(c.env.DB, {
      eventId: id,
      fam,
      isSeries: existing.recurrenceJson !== null,
      title: input.title,
      startAt: input.startAt,
      venue: input.venue,
      origin: c.get('origin'),
      now,
    });
  }

  c.executionCtx.waitUntil(
    (async () => {
      if (existing.status === 'published' && scheduleChanged && fam) {
        const updatedRow = await db.select().from(events).where(eq(events.id, id)).get();
        if (updatedRow) {
          await notifyOverlapLeaders(c.env.DB, db, allUnits, mapPublicEvent(updatedRow, fam, []));
        }
      }
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );

  return c.json({ ok: true, version: existing.version + 1 });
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

  const now = Date.now();
  const reason = (body.reason ?? '').trim().slice(0, 300) || 'Cancelled by organiser';

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE events
       SET status = 'cancelled', cancelled_reason = ?, version = version + 1, updated_at = ?
       WHERE id = ?`,
    ).bind(reason, now, id),
    ...buildCancelAndNotifyEventStatements(c.env.DB, {
      eventId: id,
      eventTitle: existing.title,
      reason,
      now,
    }),
    c.env.DB.prepare(
      `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, 'event_cancelled', 'event', ?, ?, ?)`,
    ).bind(randomId('aud'), user.id, user.email, id, `${existing.title}: ${reason}`.slice(0, 1000), now),
  ]);

  c.executionCtx.waitUntil(
    (async () => {
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );

  return c.json({ ok: true });
});