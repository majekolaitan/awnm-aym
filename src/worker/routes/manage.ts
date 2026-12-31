import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import {
  DEFAULT_HOLD_HOURS,
  INVITATION_VALID_DAYS,
  MAX_EVENT_DURATION_DAYS,
} from '../../shared/constants';
import { findClashes } from '../../shared/clashes';
import {
  buildCsv,
  formatDateTime,
  formatLagosDateKey,
  formatNaira,
  formatPhoneForCsv,
  isValidHttpUrl,
  lagosLocalToUtcMs,
  normalizeNigerianPhone,
  slugify,
} from '../../shared/format';
import {
  buildUnitMap,
  canAssignRole,
  canEditBankAccount,
  canManageUnitEvents,
  canManageUnitRegistrations,
  canRemoveRole,
  getPublishableUnits,
  isMissionAdmin,
  roleLabel,
} from '../../shared/permissions';
import { dayBeforeDateKey, expand } from '../../shared/recurrence';
import {
  bankAccountSchema,
  eventExceptionWriteSchema,
  eventWriteSchema,
  leaderInviteSchema,
} from '../../shared/schemas';
import type { LeaderRole, Unit, UnitLevel } from '../../shared/types';
import { jsonError, requireLeader, type AppEnv } from '../auth/middleware';
import { chunkArray } from '../db';
import {
  assignments,
  attendees,
  events,
  eventFamilies,
  exceptions,
  invitations,
  submissions,
  units,
  user as userTable,
} from '../db/schema';
import { randomCode, randomId } from '../services/crypto';
import { enqueueEmail, renderEmailHtml } from '../services/email';
import {
  loadEventsWithFamiliesAndExceptions,
  mapManagedEvent,
  mapPublicEvent,
} from '../services/events';
import { storeFlyer } from '../services/files';
import {
  createNotification,
  enqueueJob,
  refreshCatalogue,
  wakeSender,
} from '../services/notify';
import { writeAudit } from '../services/audit';
import { signToken, tokenExpirySeconds } from '../services/tokens';

export const manageRoutes = new Hono<AppEnv>();
manageRoutes.use('*', requireLeader);

async function getAllUnits(db: AppEnv['Variables']['db']): Promise<Unit[]> {
  const rows = await db.select().from(units);
  return rows.map((u) => ({
    id: u.id,
    level: u.level as UnitLevel,
    name: u.name,
    parentId: u.parentId,
    active: u.active,
  }));
}

async function hasActiveLeader(db: AppEnv['Variables']['db'], unitId: string): Promise<boolean> {
  const row = await db
    .select({ count: sql<number>`count(*)` })
    .from(assignments)
    .where(eq(assignments.unitId, unitId))
    .get();
  return Number(row?.count ?? 0) > 0;
}

// Leader dashboard: units I can publish for, my events, and orphaned unit events (for admins)
manageRoutes.get('/overview', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const allUnits = await getAllUnits(db);
  const publishable = getPublishableUnits(user.assignments, user.isSuperAdmin, allUnits);
  const unitIds = publishable.map((u) => u.id);

  const unitRows: Array<typeof units.$inferSelect> = [];
  for (const chunk of chunkArray(unitIds)) {
    const batch = await db
      .select()
      .from(units)
      .where(inArray(units.id, chunk));
    unitRows.push(...batch);
  }

  const evRows: Array<typeof events.$inferSelect> = [];
  for (const chunk of chunkArray(unitIds)) {
    const batch = await db
      .select()
      .from(events)
      .where(inArray(events.unitId, chunk));
    evRows.push(...batch);
  }
  evRows.sort((a, b) => b.updatedAt - a.updatedAt);

  const rel = await loadEventsWithFamiliesAndExceptions(db, evRows);
  const managed = evRows
    .map((ev) => {
      const r = rel.get(ev.id);
      return r ? mapManagedEvent(ev, r.fam, r.excs) : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Pending proof counts per event
  const pendingMap = new Map<string, number>();
  const evIds = evRows.map((e) => e.id);
  for (const chunk of chunkArray(evIds)) {
    const pendingRows = await db
      .select({
        eventId: submissions.eventId,
        count: sql<number>`count(*)`,
      })
      .from(submissions)
      .where(
        and(
          inArray(submissions.eventId, chunk),
          eq(submissions.status, 'proof_submitted'),
        ),
      )
      .groupBy(submissions.eventId);
    for (const r of pendingRows) {
      pendingMap.set(r.eventId, Number(r.count));
    }
  }

  return c.json({
    units: unitRows.map((u) => ({
      id: u.id,
      level: u.level,
      name: u.name,
      parentId: u.parentId,
      active: u.active,
      bank:
        u.bankName && u.accountName && u.accountNumber
          ? { bankName: u.bankName, accountName: u.accountName, accountNumber: u.accountNumber }
          : null,
    })),
    events: managed.map((ev) => ({
      ...ev,
      pendingProofCount: pendingMap.get(ev.id) ?? 0,
    })),
  });
});

// Upload event flyer JPEG (<= 200 KB)
manageRoutes.post('/flyer', async (c) => {
  const db = c.get('db');
  const form = await c.req.formData();
  const file = form.get('flyer');
  if (!(file instanceof File)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Choose a flyer image.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const stored = await storeFlyer(c.env.FILES, db, bytes);
  if (!stored.ok) {
    return jsonError(
      c,
      stored.code === 'STORAGE_FULL' ? 503 : 400,
      stored.code === 'STORAGE_FULL' ? 'STORAGE_FULL' : 'VALIDATION_ERROR',
      stored.message,
    );
  }
  return c.json({ key: stored.key, sizeBytes: stored.sizeBytes });
});

// Update unit's saved bank account (audited + notifies Mission admins)
manageRoutes.put('/units/:unitId/bank', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const unitId = c.req.param('unitId');
  const unitRow = await db.select().from(units).where(eq(units.id, unitId)).get();
  if (!unitRow) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');

  const unit: Unit = {
    id: unitRow.id,
    level: unitRow.level as UnitLevel,
    name: unitRow.name,
    parentId: unitRow.parentId,
    active: unitRow.active,
  };
  if (!canEditBankAccount(user.assignments, user.isSuperAdmin, unit)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot edit this unit bank account.');
  }

  const parsed = v.safeParse(bankAccountSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check bank details.');
  }

  await db
    .update(units)
    .set({
      bankName: parsed.output.bankName,
      accountName: parsed.output.accountName,
      accountNumber: parsed.output.accountNumber,
      updatedAt: Date.now(),
    })
    .where(eq(units.id, unitId));

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'unit_bank_updated',
    targetType: 'unit',
    targetId: unitId,
    details: `${unit.name}: ${parsed.output.bankName} ****${parsed.output.accountNumber.slice(-4)}`,
  });

  await createNotification(db, {
    audienceType: 'mission_admins',
    audienceId: 'all',
    type: 'bank_changed',
    title: 'Saved bank account updated',
    body: `${user.name} updated the saved bank account for ${unit.name}.`,
    link: '/admin',
  });

  return c.json({ ok: true });
});

// Get single managed event
manageRoutes.get('/events/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const ev = await db.select().from(events).where(eq(events.id, id)).get();
  if (!ev) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const unitRow = await db.select().from(units).where(eq(units.id, ev.unitId)).get();
  if (!unitRow) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');
  const unit: Unit = {
    id: unitRow.id,
    level: unitRow.level as UnitLevel,
    name: unitRow.name,
    parentId: unitRow.parentId,
    active: unitRow.active,
  };
  if (
    !canManageUnitEvents(user.assignments, user.isSuperAdmin, unit) &&
    !isMissionAdmin(user.assignments, user.isSuperAdmin)
  ) {
    return jsonError(c, 403, 'FORBIDDEN', 'You do not have access to this event.');
  }

  const rel = await loadEventsWithFamiliesAndExceptions(db, [ev]);
  const data = rel.get(ev.id);
  if (!data) return jsonError(c, 404, 'NOT_FOUND', 'Event family not found.');

  return c.json({ event: mapManagedEvent(ev, data.fam, data.excs) });
});

async function notifyOverlapLeaders(
  db: AppDb,
  allUnits: Unit[],
  candidateEv: ReturnType<typeof mapPublicEvent>,
  candidateOccurrenceOnly?: ReturnType<typeof expand>[number],
) {
  const existingRows = await db
    .select()
    .from(events)
    .where(eq(events.status, 'published'));
  const rel = await loadEventsWithFamiliesAndExceptions(db, existingRows);
  const existingPub = existingRows
    .map((r) => {
      const data = rel.get(r.id);
      return data ? mapPublicEvent(r, data.fam, data.excs) : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const clashes = findClashes({
    candidate: candidateEv,
    candidateOccurrenceOnly,
    existingEvents: existingPub,
    units: allUnits,
    fromMs: Date.now(),
  });

  // Notify leaders of affected units below
  const seenUnits = new Set<string>();
  for (const b of clashes.below) {
    const key = `${b.unitId}:${b.eventId}`;
    if (seenUnits.has(key)) continue;
    seenUnits.add(key);
    await createNotification(db, {
      audienceType: 'unit_leaders',
      audienceId: b.unitId,
      type: 'overlap_notice',
      title: 'Higher-unit event overlaps yours',
      body: `${candidateEv.title} (${formatDateTime(candidateOccurrenceOnly?.startAt ?? candidateEv.startAt)}) overlaps ${b.title}. Open Manage to cancel that date if needed.`,
      link: `/manage/events/${b.eventId}`,
    });
  }
}

type AppDb = AppEnv['Variables']['db'];

// Create event (draft or published)
manageRoutes.post('/events', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const parsed = v.safeParse(eventWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.issues) {
      const path = issue.path?.map((p) => String(p.key)).join('.') || 'form';
      if (!fields[path]) fields[path] = issue.message;
    }
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Please check the event form.', fields);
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

  // Domain checks
  if (input.endAt <= input.startAt) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'End time must be after start time.');
  }
  if (input.endAt - input.startAt > MAX_EVENT_DURATION_DAYS * 86400000) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'An event cannot last more than 31 days.');
  }
  if (input.onlineOnly && (!input.onlineLink || !isValidHttpUrl(input.onlineLink))) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Online-only events need an https link.');
  }
  if (!input.onlineOnly && (!input.venue || !input.town)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter venue and town, or tick Online only.');
  }
  if (input.recurrence && input.timezone !== 'Africa/Lagos') {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Recurring series use Africa/Lagos time only.');
  }
  const contactPhone = normalizeNigerianPhone(input.contactPhone);
  if (!contactPhone) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter a valid contact phone number.');
  }
  if (!input.recurrence && input.registration.closesAt !== null && input.registration.closesAt > input.endAt) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Registration must close no later than the event end time.');
  }
  if (
    !input.recurrence &&
    input.registration.opensAt !== null &&
    input.registration.closesAt !== null &&
    input.registration.opensAt >= input.registration.closesAt
  ) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Registration closing time must be after opening time.');
  }
  const feeKobo = input.registration.feeNaira * 100;
  if (input.registration.enabled && feeKobo > 0 && !input.bank) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Add bank account details for a paid event.');
  }
  if (!input.recurrence && input.registration.closesAt !== null && input.registration.closesAt > input.endAt) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Registration must close no later than the event end time.');
  }
  if (
    !input.recurrence &&
    input.registration.opensAt !== null &&
    input.registration.closesAt !== null &&
    input.registration.opensAt >= input.registration.closesAt
  ) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Registration closing time must be after opening time.');
  }

  const now = Date.now();
  const familyId = randomId('fam');
  const eventId = randomId('ev');
  const slug = slugify(input.title);

  const holdHours =
    feeKobo > 0
      ? input.registration.holdHours ?? (input.registration.capacity ? DEFAULT_HOLD_HOURS : null)
      : null;

  let code = randomCode(6);
  let famInserted = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    code = randomCode(6);
    try {
      await db.insert(eventFamilies).values({
        id: familyId,
        code,
        slug,
        createdAt: now,
        updatedAt: now,
      });
      famInserted = true;
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('UNIQUE constraint failed')) throw err;
    }
  }
  if (!famInserted) {
    return jsonError(c, 500, 'INTERNAL_ERROR', 'Could not create a unique event link. Try again.');
  }

  await db.insert(events).values({
    id: eventId,
    familyId,
    unitId: input.unitId,
    title: input.title,
    categoryId: input.categoryId,
    description: input.description,
    startAt: input.startAt,
    endAt: input.endAt,
    allDay: input.allDay,
    timezone: input.timezone,
    onlineOnly: input.onlineOnly,
    venue: input.onlineOnly ? '' : input.venue,
    street: input.onlineOnly ? '' : input.street,
    town: input.onlineOnly ? '' : input.town,
    state: input.state,
    onlineLink: input.onlineLink,
    contactName: input.contactName,
    contactPhone,
    flyerKey: input.flyerKey,
    recurrenceJson: input.recurrence ? JSON.stringify(input.recurrence) : null,
    seriesEndDate: null,
    prevEventId: null,
    status: input.status,
    remindersJson: JSON.stringify(input.reminders),
    notifyMembers: input.notifyMembers,
    notifiedAt: input.status === 'published' && input.notifyMembers ? now : null,
    regEnabled: input.registration.enabled,
    regEligibility: input.registration.eligibility,
    regCapacity: input.registration.capacity,
    regOpensAt: input.registration.opensAt,
    regClosesAt: input.registration.closesAt,
    regSeriesOpensDays: input.registration.seriesOpensDaysBefore,
    regFeeKobo: feeKobo,
    regHoldHours: holdHours,
    regGroupEnabled: input.registration.groupEnabled,
    regGroupMaxSize: input.registration.groupMaxSize,
    bankName: input.bank?.bankName ?? null,
    bankAccountName: input.bank?.accountName ?? null,
    bankAccountNumber: input.bank?.accountNumber ?? null,
    version: 1,
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
  });

  if (input.clashOverride && input.status === 'published') {
    await writeAudit(db, {
      actorUserId: user.id,
      actorLabel: user.email,
      action: 'clash_override',
      targetType: 'event',
      targetId: eventId,
      details: `Published "${input.title}" with clash warning acknowledged`,
    });
  }

  if (input.status === 'published') {
    const createdRow = await db.select().from(events).where(eq(events.id, eventId)).get();
    const famRow = await db.select().from(eventFamilies).where(eq(eventFamilies.id, familyId)).get();
    if (createdRow && famRow) {
      const pubEv = mapPublicEvent(createdRow, famRow, []);
      if (input.notifyMembers) {
        await createNotification(db, {
          audienceType: 'unit_feed',
          audienceId: input.unitId,
          type: 'new_event',
          title: `New event: ${input.title}`,
          body: `${formatDateTime(input.startAt)}${input.venue ? ` · ${input.venue}` : ''}`,
          link: `/e/${slug}-${code}`,
        });
        await enqueueJob(db, {
          dedupeKey: `new_ev:${eventId}`,
          type: 'new_event_push',
          payload: {
            unitId: input.unitId,
            eventId,
            title: input.title,
            body: `${formatDateTime(input.startAt)} · ${unit.name}`,
            link: `/e/${slug}-${code}`,
          },
        });
      }
      c.executionCtx.waitUntil(
        (async () => {
          await notifyOverlapLeaders(db, allUnits, pubEv);
          await refreshCatalogue(c.env.CATALOGUE);
          await wakeSender(c.env.SENDER);
        })(),
      );
    }
  }

  return c.json({ id: eventId, code, slug }, 201);
});

// Update event (optimistic concurrency + change notifications + bank change notifications)
manageRoutes.put('/events/:id', async (c) => {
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
  if (!input.recurrence && input.registration.closesAt !== null && input.registration.closesAt > input.endAt) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Registration must close no later than the event end time.');
  }
  if (
    !input.recurrence &&
    input.registration.opensAt !== null &&
    input.registration.closesAt !== null &&
    input.registration.opensAt >= input.registration.closesAt
  ) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Registration closing time must be after opening time.');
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
      title: input.title,
      categoryId: input.categoryId,
      description: input.description,
      startAt: input.startAt,
      endAt: input.endAt,
      allDay: input.allDay,
      timezone: input.timezone,
      onlineOnly: input.onlineOnly,
      venue: input.onlineOnly ? '' : input.venue,
      street: input.onlineOnly ? '' : input.street,
      town: input.onlineOnly ? '' : input.town,
      state: input.state,
      onlineLink: input.onlineLink,
      contactName: input.contactName,
      contactPhone,
      flyerKey: input.flyerKey,
      recurrenceJson: input.recurrence ? JSON.stringify(input.recurrence) : null,
      status: existing.status === 'hidden' ? 'hidden' : input.status,
      remindersJson: JSON.stringify(input.reminders),
      notifyMembers: input.notifyMembers,
      notifiedAt: existing.notifiedAt ?? (firstPublish && input.notifyMembers ? now : null),
      regEnabled: input.registration.enabled,
      regEligibility: input.registration.eligibility,
      regCapacity: input.registration.capacity,
      regOpensAt: input.registration.opensAt,
      regClosesAt: input.registration.closesAt,
      regSeriesOpensDays: input.registration.seriesOpensDaysBefore,
      regFeeKobo: feeKobo,
      regHoldHours: feeKobo > 0 ? input.registration.holdHours : null,
      regGroupEnabled: input.registration.groupEnabled,
      regGroupMaxSize: input.registration.groupMaxSize,
      bankName: input.bank?.bankName ?? null,
      bankAccountName: input.bank?.accountName ?? null,
      bankAccountNumber: input.bank?.accountNumber ?? null,
      version: existing.version + 1,
      updatedAt: now,
    })
    .where(and(eq(events.id, id), eq(events.version, existing.version)));

  const fam = await db.select().from(eventFamilies).where(eq(eventFamilies.id, existing.familyId)).get();

  if (input.clashOverride && input.status === 'published') {
    await writeAudit(db, {
      actorUserId: user.id,
      actorLabel: user.email,
      action: 'clash_override',
      targetType: 'event',
      targetId: id,
      details: `Updated "${input.title}" with clash warning acknowledged`,
    });
  }

  if (bankChanged && existing.status === 'published') {
    await writeAudit(db, {
      actorUserId: user.id,
      actorLabel: user.email,
      action: 'event_bank_updated',
      targetType: 'event',
      targetId: id,
      details: `Bank account updated on ${input.title}`,
    });
    await createNotification(db, {
      audienceType: 'mission_admins',
      audienceId: 'all',
      type: 'bank_changed',
      title: 'Event bank account updated',
      body: `${user.name} updated the bank account on "${input.title}" (${unit.name}).`,
      link: `/manage/events/${id}`,
    });
    const unpaid = await db
      .select()
      .from(submissions)
      .where(and(eq(submissions.eventId, id), eq(submissions.status, 'pending_payment')));
    for (const s of unpaid) {
      if (s.userId) {
        await createNotification(db, {
          audienceType: 'person',
          audienceId: s.userId,
          type: 'event_bank_changed',
          title: 'Payment account changed',
          body: `The bank account for ${input.title} was updated. Check your ticket before transferring.`,
          link: '/tickets',
        });
      }
      if (s.email) {
        const htmlBody = renderEmailHtml({
          title: 'Payment account updated',
          bodyParagraphs: [
            `The payment bank account for ${input.title} has changed.`,
            'Please check your registration link before making a transfer.',
          ],
        });
        await enqueueEmail(db, {
          dedupeKey: `bank_chg:${s.id}:${now}`,
          priority: 'transactional',
          toEmail: s.email,
          subject: `Bank account updated for ${input.title}`,
          htmlBody,
          textBody: `The bank account for ${input.title} has changed. Check your registration link before transferring.`,
        });
      }
    }
    if (unpaid.length > 0) {
      await enqueueJob(db, {
        dedupeKey: `bank_chg_push:${id}:${now}`,
        type: 'event_bank_changed',
        payload: {
          eventId: id,
          title: 'Payment account changed',
          body: `The bank account for ${input.title} was updated. Check your ticket before transferring.`,
          link: '/tickets',
        },
      });
    }
  }

  if (existing.status === 'published' && dateOrVenueChanged && fam) {
    await enqueueJob(db, {
      dedupeKey: `ev_chg:${id}:${now}`,
      type: 'event_changed',
      payload: {
        eventId: id,
        familyId: existing.familyId,
        occurrenceKey: existing.recurrenceJson ? '' : 'single',
        title: `Event updated: ${input.title}`,
        body: `${formatDateTime(input.startAt)}${input.venue ? ` · ${input.venue}` : ''}`,
        link: `/e/${fam.slug}-${fam.code}`,
      },
    });
    const liveRegs = await db
      .select()
      .from(submissions)
      .where(
        and(
          eq(submissions.eventId, id),
          sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
        ),
      );
    for (const s of liveRegs) {
      if (s.userId) {
        await createNotification(db, {
          audienceType: 'person',
          audienceId: s.userId,
          type: 'event_changed',
          title: `Event updated: ${input.title}`,
          body: `${formatDateTime(input.startAt)}${input.venue ? ` · ${input.venue}` : ''}`,
          link: `/e/${fam.slug}-${fam.code}`,
        });
      }
      if (s.email) {
        await enqueueEmail(db, {
          dedupeKey: `ev_chg_em:${s.id}:${now}`,
          priority: 'transactional',
          toEmail: s.email,
          subject: `Event updated: ${input.title}`,
          htmlBody: renderEmailHtml({
            title: `Event updated: ${input.title}`,
            bodyParagraphs: [
              `The date, time or venue for ${input.title} has changed.`,
              `Updated schedule: ${formatDateTime(input.startAt)}${input.venue ? ` · ${input.venue}` : ''}`,
            ],
            ctaLabel: 'View updated event',
            ctaUrl: `${c.get('origin')}/e/${fam.slug}-${fam.code}`,
          }),
          textBody: `${input.title} has been updated: ${formatDateTime(input.startAt)}${input.venue ? ` · ${input.venue}` : ''}`,
        });
      }
    }
  }

  c.executionCtx.waitUntil(
    (async () => {
      if (existing.status === 'published' && scheduleChanged && fam) {
        const updatedRow = await db.select().from(events).where(eq(events.id, id)).get();
        if (updatedRow) {
          const pubEv = mapPublicEvent(updatedRow, fam, []);
          await notifyOverlapLeaders(db, allUnits, pubEv);
        }
      }
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );

  return c.json({ ok: true, version: existing.version + 1 });
});

// Delete draft only (published cannot be deleted)
manageRoutes.delete('/events/:id', async (c) => {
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

// Cancel whole event (irreversible, notifies registrants)
manageRoutes.post('/events/:id/cancel', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as { reason?: string };

  const existing = await db.select().from(events).where(eq(events.id, id)).get();
  if (!existing) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const unitRow = await db.select().from(units).where(eq(units.id, existing.unitId)).get();
  if (!unitRow) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');
  const unit: Unit = {
    id: unitRow.id,
    level: unitRow.level as UnitLevel,
    name: unitRow.name,
    parentId: unitRow.parentId,
    active: unitRow.active,
  };
  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot cancel this event.');
  }

  const now = Date.now();
  const reason = (body.reason ?? '').trim().slice(0, 300) || 'Cancelled by organiser';

  await db
    .update(events)
    .set({
      status: 'cancelled',
      cancelledReason: reason,
      version: existing.version + 1,
      updatedAt: now,
    })
    .where(eq(events.id, id));

  const liveSubs = await db
    .select()
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, id),
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  for (const s of liveSubs) {
    await db
      .update(submissions)
      .set({
        status: 'cancelled',
        refundToArrange: s.status === 'confirmed' && s.feeKobo > 0,
        updatedAt: now,
      })
      .where(eq(submissions.id, s.id));
    if (s.userId) {
      await createNotification(db, {
        audienceType: 'person',
        audienceId: s.userId,
        type: 'event_cancelled',
        title: `Cancelled: ${existing.title}`,
        body: reason,
        link: '/tickets',
      });
    }
    if (s.email) {
      const htmlBody = renderEmailHtml({
        title: `Event cancelled: ${existing.title}`,
        bodyParagraphs: [
          `Unfortunately, ${existing.title} has been cancelled.`,
          `Reason: ${reason}`,
          s.status === 'confirmed' && s.feeKobo > 0
            ? 'Please contact the organiser to arrange your refund offline.'
            : 'No further action is needed.',
        ],
      });
      await enqueueEmail(db, {
        dedupeKey: `ev_cancel:${s.id}`,
        priority: 'transactional',
        toEmail: s.email,
        subject: `Cancelled: ${existing.title}`,
        htmlBody,
        textBody: `${existing.title} has been cancelled. Reason: ${reason}`,
      });
    }
  }

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'event_cancelled',
    targetType: 'event',
    targetId: id,
    details: `${existing.title}: ${reason}`,
  });

  c.executionCtx.waitUntil(
    (async () => {
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );

  return c.json({ ok: true });
});

// Edit or cancel a single occurrence of a series ("This occurrence only")
manageRoutes.put('/events/:id/exceptions', async (c) => {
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

  const parsed = v.safeParse(eventExceptionWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Invalid exception.');
  }
  const input = parsed.output;
  const now = Date.now();

  // Past occurrences cannot be changed (Spec §6)
  const occMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(input.occurrenceKey);
  if (occMatch) {
    const occStartMs = lagosLocalToUtcMs(
      Number(occMatch[1]),
      Number(occMatch[2]),
      Number(occMatch[3]),
      Number(occMatch[4]),
      Number(occMatch[5]),
    );
    if (occStartMs < now) {
      return jsonError(c, 409, 'CONFLICT', 'Past occurrences cannot be changed.');
    }
  }

  await db
    .insert(exceptions)
    .values({
      eventId: id,
      occurrenceKey: input.occurrenceKey,
      cancelled: input.cancelled,
      reason: input.reason,
      startAt: input.startAt,
      endAt: input.endAt,
      allDay: input.allDay,
      venue: input.venue,
      town: input.town,
      street: input.street,
      state: input.state,
      onlineOnly: input.onlineOnly,
      onlineLink: input.onlineLink,
      title: input.title,
      description: input.description,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [exceptions.eventId, exceptions.occurrenceKey],
      set: {
        cancelled: input.cancelled,
        reason: input.reason,
        startAt: input.startAt,
        endAt: input.endAt,
        allDay: input.allDay,
        venue: input.venue,
        town: input.town,
        street: input.street,
        state: input.state,
        onlineOnly: input.onlineOnly,
        onlineLink: input.onlineLink,
        title: input.title,
        description: input.description,
        updatedAt: now,
      },
    });

  if (input.clashOverride) {
    await writeAudit(db, {
      actorUserId: user.id,
      actorLabel: user.email,
      action: 'clash_override',
      targetType: 'event',
      targetId: id,
      details: `Updated occurrence ${input.occurrenceKey} with clash warning acknowledged`,
    });
  }

  const fam = await db.select().from(eventFamilies).where(eq(eventFamilies.id, existing.familyId)).get();

  if (input.cancelled) {
    const affected = await db
      .select()
      .from(submissions)
      .where(
        and(
          eq(submissions.eventId, id),
          eq(submissions.occurrenceKey, input.occurrenceKey),
          sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
        ),
      );
    for (const s of affected) {
      await db
        .update(submissions)
        .set({
          status: 'cancelled',
          refundToArrange: s.status === 'confirmed' && s.feeKobo > 0,
          updatedAt: now,
        })
        .where(eq(submissions.id, s.id));
      if (s.userId) {
        await createNotification(db, {
          audienceType: 'person',
          audienceId: s.userId,
          type: 'occurrence_cancelled',
          title: `Date cancelled: ${existing.title}`,
          body: input.reason || `The ${input.occurrenceKey.slice(0, 10)} session was cancelled.`,
          link: '/tickets',
        });
      }
      if (s.email) {
        await enqueueEmail(db, {
          dedupeKey: `occ_cancel:${s.id}:${now}`,
          priority: 'transactional',
          toEmail: s.email,
          subject: `Cancelled date: ${existing.title}`,
          htmlBody: renderEmailHtml({
            title: `Session cancelled: ${existing.title}`,
            bodyParagraphs: [
              `The session on ${input.occurrenceKey.slice(0, 10)} has been cancelled.`,
              input.reason ? `Reason: ${input.reason}` : 'Other dates in this series are unchanged.',
            ],
          }),
          textBody: `${existing.title} on ${input.occurrenceKey.slice(0, 10)} was cancelled. ${input.reason ?? ''}`,
        });
      }
    }
    if (fam) {
      await enqueueJob(db, {
        dedupeKey: `occ_cancel_push:${id}:${input.occurrenceKey}:${now}`,
        type: 'event_changed',
        payload: {
          eventId: id,
          familyId: existing.familyId,
          occurrenceKey: input.occurrenceKey,
          title: `Date cancelled: ${existing.title}`,
          body: input.reason || `The ${input.occurrenceKey.slice(0, 10)} session was cancelled.`,
          link: `/e/${fam.slug}-${fam.code}?d=${input.occurrenceKey.slice(0, 10)}`,
        },
      });
    }
  } else if (fam) {
    // Notify followers & registrants when a single occurrence is edited/moved
    const occTitle = input.title ?? existing.title;
    const occStartLabel = input.startAt ? formatDateTime(input.startAt) : input.occurrenceKey.slice(0, 10);
    await enqueueJob(db, {
      dedupeKey: `occ_chg_push:${id}:${input.occurrenceKey}:${now}`,
      type: 'event_changed',
      payload: {
        eventId: id,
        familyId: existing.familyId,
        occurrenceKey: input.occurrenceKey,
        title: `Date updated: ${occTitle}`,
        body: `${occStartLabel}${input.venue ? ` · ${input.venue}` : ''}`,
        link: `/e/${fam.slug}-${fam.code}?d=${input.occurrenceKey.slice(0, 10)}`,
      },
    });
    const affected = await db
      .select()
      .from(submissions)
      .where(
        and(
          eq(submissions.eventId, id),
          eq(submissions.occurrenceKey, input.occurrenceKey),
          sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
        ),
      );
    for (const s of affected) {
      if (s.userId) {
        await createNotification(db, {
          audienceType: 'person',
          audienceId: s.userId,
          type: 'event_changed',
          title: `Date updated: ${occTitle}`,
          body: `${occStartLabel}${input.venue ? ` · ${input.venue}` : ''}`,
          link: '/tickets',
        });
      }
      if (s.email) {
        await enqueueEmail(db, {
          dedupeKey: `occ_chg_em:${s.id}:${now}`,
          priority: 'transactional',
          toEmail: s.email,
          subject: `Date updated: ${occTitle}`,
          htmlBody: renderEmailHtml({
            title: `Session updated: ${occTitle}`,
            bodyParagraphs: [
              `The ${input.occurrenceKey.slice(0, 10)} session has changed.`,
              `Updated details: ${occStartLabel}${input.venue ? ` · ${input.venue}` : ''}`,
            ],
          }),
          textBody: `${occTitle} (${input.occurrenceKey.slice(0, 10)}) updated: ${occStartLabel}`,
        });
      }
    }
  }

  c.executionCtx.waitUntil(
    (async () => {
      if (!input.cancelled && input.startAt !== null && fam) {
        const pubEv = mapPublicEvent(existing, fam, []);
        const movedOcc = {
          eventId: pubEv.id,
          familyId: pubEv.familyId,
          code: pubEv.code,
          slug: pubEv.slug,
          unitId: pubEv.unitId,
          categoryId: pubEv.categoryId,
          occurrenceKey: input.occurrenceKey,
          originalDate: input.occurrenceKey.slice(0, 10),
          date: formatLagosDateKey(input.startAt),
          startAt: input.startAt,
          endAt: input.endAt ?? input.startAt + Math.max(60000, existing.endAt - existing.startAt),
          allDay: input.allDay ?? existing.allDay,
          timezone: pubEv.timezone,
          title: input.title ?? pubEv.title,
          description: input.description ?? pubEv.description,
          venue: input.venue ?? pubEv.venue,
          street: input.street ?? pubEv.street,
          town: input.town ?? pubEv.town,
          state: input.state ?? pubEv.state,
          onlineOnly: input.onlineOnly ?? pubEv.onlineOnly,
          onlineLink: input.onlineLink ?? pubEv.onlineLink,
          contactName: pubEv.contactName,
          contactPhone: pubEv.contactPhone,
          flyerKey: pubEv.flyerKey,
          status: pubEv.status,
          cancelled: false,
          cancelledReason: null,
          isSeries: true,
          hasException: true,
          registration: pubEv.registration,
        };
        await notifyOverlapLeaders(db, allUnits, pubEv, movedOcc);
      }
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );

  return c.json({ ok: true });
});

// Split series ("This and following") keeping the same familyId/public link
manageRoutes.post('/events/:id/split', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');

  const existing = await db.select().from(events).where(eq(events.id, id)).get();
  if (!existing || !existing.recurrenceJson) {
    return jsonError(c, 404, 'NOT_FOUND', 'Series not found.');
  }

  const allUnits = await getAllUnits(db);
  const unit = allUnits.find((u) => u.id === existing.unitId);
  if (!unit || !canManageUnitEvents(user.assignments, user.isSuperAdmin, unit)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot edit this series.');
  }

  const rawBody = (await c.req.json().catch(() => ({}))) as {
    splitDate?: string;
    event?: unknown;
    clashOverride?: boolean;
  };
  const splitDate = (rawBody.splitDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(splitDate)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Valid split date (YYYY-MM-DD) is required.');
  }

  const parsed = v.safeParse(eventWriteSchema, rawBody.event);
  if (!parsed.success || !parsed.output.recurrence) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide valid series details.');
  }
  const input = parsed.output;
  const now = Date.now();
  const fam = await db.select().from(eventFamilies).where(eq(eventFamilies.id, existing.familyId)).get();
  if (!fam) return jsonError(c, 404, 'NOT_FOUND', 'Event family not found.');

  // On the first occurrence, "This and following" edits the whole series (Spec §6)
  const firstDateKey = formatLagosDateKey(existing.startAt);
  if (splitDate <= firstDateKey) {
    const contactPhone = normalizeNigerianPhone(input.contactPhone) ?? existing.contactPhone;
    const feeKobo = input.registration.feeNaira * 100;
    await db
      .update(events)
      .set({
        title: input.title,
        categoryId: input.categoryId,
        description: input.description,
        startAt: input.startAt,
        endAt: input.endAt,
        allDay: input.allDay,
        timezone: 'Africa/Lagos',
        onlineOnly: input.onlineOnly,
        venue: input.onlineOnly ? '' : input.venue,
        street: input.onlineOnly ? '' : input.street,
        town: input.onlineOnly ? '' : input.town,
        state: input.state,
        onlineLink: input.onlineLink,
        contactName: input.contactName,
        contactPhone,
        flyerKey: input.flyerKey,
        recurrenceJson: JSON.stringify(input.recurrence),
        remindersJson: JSON.stringify(input.reminders),
        regEnabled: input.registration.enabled,
        regEligibility: input.registration.eligibility,
        regCapacity: input.registration.capacity,
        regOpensAt: input.registration.opensAt,
        regClosesAt: input.registration.closesAt,
        regSeriesOpensDays: input.registration.seriesOpensDaysBefore,
        regFeeKobo: feeKobo,
        regHoldHours: feeKobo > 0 ? input.registration.holdHours : null,
        regGroupEnabled: input.registration.groupEnabled,
        regGroupMaxSize: input.registration.groupMaxSize,
        bankName: input.bank?.bankName ?? null,
        bankAccountName: input.bank?.accountName ?? null,
        bankAccountNumber: input.bank?.accountNumber ?? null,
        version: existing.version + 1,
        updatedAt: now,
      })
      .where(eq(events.id, id));

    if (rawBody.clashOverride) {
      await writeAudit(db, {
        actorUserId: user.id,
        actorLabel: user.email,
        action: 'clash_override',
        targetType: 'event',
        targetId: id,
        details: `Updated whole series from first occurrence (${splitDate}) with clash warning acknowledged`,
      });
    }

    c.executionCtx.waitUntil(
      (async () => {
        const updatedRow = await db.select().from(events).where(eq(events.id, id)).get();
        if (updatedRow) {
          await notifyOverlapLeaders(db, allUnits, mapPublicEvent(updatedRow, fam, []));
        }
        await refreshCatalogue(c.env.CATALOGUE);
        await wakeSender(c.env.SENDER);
      })(),
    );
    return c.json({ ok: true, editedWholeSeries: true });
  }

  // When splitting after the first occurrence, the new segment cannot start before splitDate
  const newStartDateKey = formatLagosDateKey(input.startAt);
  if (newStartDateKey < splitDate) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      `Start date for this and following occurrences must be on or after ${splitDate}.`,
      { startAt: `Must be on or after ${splitDate}.` },
    );
  }
  if (input.endAt <= input.startAt) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      'End time must be after start time.',
      { endAt: 'End time must be after start time.' },
    );
  }

  // Block removing future dates that have live registrations
  const futureLive = await db
    .select({ occurrenceKey: submissions.occurrenceKey })
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, id),
        sql`${submissions.occurrenceKey} >= ${splitDate}`,
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  const newEventId = randomId('ev');
  const candidatePub = mapPublicEvent(
    {
      ...existing,
      id: newEventId,
      startAt: input.startAt,
      endAt: input.endAt,
      recurrenceJson: JSON.stringify(input.recurrence),
      seriesEndDate: null,
    },
    fam,
    [],
  );

  // Expand across chunked 185-day windows up to the furthest live registration / exception (max 2 years)
  const oldExcs = await db.select().from(exceptions).where(eq(exceptions.eventId, id));
  let maxTargetMs = input.startAt + 185 * 86400000;
  for (const r of futureLive) {
    const dk = r.occurrenceKey.slice(0, 10);
    const parsedMs = Date.parse(`${dk}T00:00:00Z`);
    if (!Number.isNaN(parsedMs) && parsedMs + 7 * 86400000 > maxTargetMs) {
      maxTargetMs = Math.min(input.startAt + 730 * 86400000, parsedMs + 7 * 86400000);
    }
  }
  for (const ex of oldExcs) {
    const dk = ex.occurrenceKey.slice(0, 10);
    if (dk < splitDate) continue;
    const parsedMs = Date.parse(`${dk}T00:00:00Z`);
    if (!Number.isNaN(parsedMs) && parsedMs + 7 * 86400000 > maxTargetMs) {
      maxTargetMs = Math.min(input.startAt + 730 * 86400000, parsedMs + 7 * 86400000);
    }
  }

  const newDates = new Map<string, string>();
  let cursor = input.startAt - 86400000;
  while (cursor < maxTargetMs) {
    const windowEnd = Math.min(maxTargetMs, cursor + 185 * 86400000);
    const chunk = expand(candidatePub, [], cursor, windowEnd);
    for (const o of chunk) {
      if (o.originalDate >= splitDate) {
        newDates.set(o.originalDate, o.occurrenceKey);
      }
    }
    cursor = windowEnd;
  }

  for (const r of futureLive) {
    const dKey = r.occurrenceKey.slice(0, 10);
    if (!newDates.has(dKey)) {
      return jsonError(
        c,
        409,
        'CONFLICT',
        `Cancel ${dKey} first — it has live registrations and would be removed by this change.`,
      );
    }
  }

  const endOldDate = dayBeforeDateKey(splitDate);
  await db
    .update(events)
    .set({ seriesEndDate: endOldDate, version: existing.version + 1, updatedAt: now })
    .where(eq(events.id, id));

  const contactPhone = normalizeNigerianPhone(input.contactPhone) ?? existing.contactPhone;
  const feeKobo = input.registration.feeNaira * 100;

  await db.insert(events).values({
    id: newEventId,
    familyId: existing.familyId,
    unitId: existing.unitId,
    title: input.title,
    categoryId: input.categoryId,
    description: input.description,
    startAt: input.startAt,
    endAt: input.endAt,
    allDay: input.allDay,
    timezone: 'Africa/Lagos',
    onlineOnly: input.onlineOnly,
    venue: input.onlineOnly ? '' : input.venue,
    street: input.onlineOnly ? '' : input.street,
    town: input.onlineOnly ? '' : input.town,
    state: input.state,
    onlineLink: input.onlineLink,
    contactName: input.contactName,
    contactPhone,
    flyerKey: input.flyerKey,
    recurrenceJson: JSON.stringify(input.recurrence),
    seriesEndDate: null,
    prevEventId: id,
    status: 'published',
    remindersJson: JSON.stringify(input.reminders),
    notifyMembers: false,
    notifiedAt: existing.notifiedAt,
    regEnabled: input.registration.enabled,
    regEligibility: input.registration.eligibility,
    regCapacity: input.registration.capacity,
    regOpensAt: input.registration.opensAt,
    regClosesAt: input.registration.closesAt,
    regSeriesOpensDays: input.registration.seriesOpensDaysBefore,
    regFeeKobo: feeKobo,
    regHoldHours: feeKobo > 0 ? input.registration.holdHours : null,
    regGroupEnabled: input.registration.groupEnabled,
    regGroupMaxSize: input.registration.groupMaxSize,
    bankName: input.bank?.bankName ?? null,
    bankAccountName: input.bank?.accountName ?? null,
    bankAccountNumber: input.bank?.accountNumber ?? null,
    version: 1,
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
  });

  // Migrate matching future registrations & exceptions (from splitDate onward only)
  for (const [dateKey, newOccKey] of newDates.entries()) {
    if (dateKey < splitDate) continue;
    await db
      .update(submissions)
      .set({ eventId: newEventId, occurrenceKey: newOccKey, updatedAt: now })
      .where(
        and(
          eq(submissions.eventId, id),
          sql`substr(${submissions.occurrenceKey}, 1, 10) >= ${splitDate}`,
          sql`substr(${submissions.occurrenceKey}, 1, 10) = ${dateKey}`,
        ),
      );
  }

  for (const ex of oldExcs) {
    const dKey = ex.occurrenceKey.slice(0, 10);
    if (dKey >= splitDate && newDates.has(dKey)) {
      await db.insert(exceptions).values({
        ...ex,
        eventId: newEventId,
        occurrenceKey: newDates.get(dKey)!,
        updatedAt: now,
      });
    }
  }

  if (rawBody.clashOverride) {
    await writeAudit(db, {
      actorUserId: user.id,
      actorLabel: user.email,
      action: 'clash_override',
      targetType: 'event',
      targetId: newEventId,
      details: `Split series from ${splitDate} with clash warning acknowledged`,
    });
  }

  c.executionCtx.waitUntil(
    (async () => {
      await notifyOverlapLeaders(db, allUnits, candidatePub);
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );
  return c.json({ ok: true, newEventId });
});

// List registrations for an event
manageRoutes.get('/events/:id/registrations', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const eventId = c.req.param('id');
  const statusFilter = c.req.query('status') || '';
  const occFilter = c.req.query('occ') || '';

  const ev = await db.select().from(events).where(eq(events.id, eventId)).get();
  if (!ev) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  const unitRow = await db.select().from(units).where(eq(units.id, ev.unitId)).get();
  if (!unitRow) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');
  const unit: Unit = {
    id: unitRow.id,
    level: unitRow.level as UnitLevel,
    name: unitRow.name,
    parentId: unitRow.parentId,
    active: unitRow.active,
  };
  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot view registrations for this event.');
  }

  const subRows = await db
    .select()
    .from(submissions)
    .where(eq(submissions.eventId, eventId))
    .orderBy(desc(submissions.createdAt));

  const attJoinRows =
    subRows.length > 0
      ? await db
          .select({ attendee: attendees })
          .from(attendees)
          .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
          .where(eq(submissions.eventId, eventId))
      : [];
  const attMap = new Map<string, Array<typeof attendees.$inferSelect>>();
  for (const { attendee: a } of attJoinRows) {
    const list = attMap.get(a.submissionId) ?? [];
    list.push(a);
    attMap.set(a.submissionId, list);
  }

  // Detect duplicate transaction references across submissions
  const txCounts = new Map<string, number>();
  for (const s of subRows) {
    if (s.txRef) {
      const k = s.txRef.trim().toLowerCase();
      txCounts.set(k, (txCounts.get(k) ?? 0) + 1);
    }
  }

  const now = Date.now();
  const exp = tokenExpirySeconds(ev.endAt);

  const items = await Promise.all(
    subRows
      .filter((s) => {
        const eff =
          s.status === 'pending_payment' && s.holdExpiresAt && s.holdExpiresAt <= now
            ? 'expired'
            : s.status;
        if (statusFilter && eff !== statusFilter) return false;
        if (occFilter && s.occurrenceKey !== occFilter) return false;
        return true;
      })
      .map(async (s) => {
        const eff =
          s.status === 'pending_payment' && s.holdExpiresAt && s.holdExpiresAt <= now
            ? 'expired'
            : s.status;
        const atts = attMap.get(s.id) ?? [];
        return {
          id: s.id,
          eventId: s.eventId,
          occurrenceKey: s.occurrenceKey,
          paymentRef: s.paymentRef,
          isGroup: s.isGroup,
          email: s.email,
          phone: s.phone,
          churchLabel: s.churchLabel,
          status: eff,
          feeKobo: s.feeKobo,
          totalDueKobo: s.totalDueKobo,
          holdExpiresAt: s.holdExpiresAt,
          senderName: s.senderName,
          txRef: s.txRef,
          hasReceipt: Boolean(s.receiptKey),
          receiptContentType: s.receiptContentType,
          reasonOrNote: s.reasonOrNote,
          refundToArrange: s.refundToArrange,
          txRefDuplicateWarning: s.txRef
            ? (txCounts.get(s.txRef.trim().toLowerCase()) ?? 0) > 1
            : false,
          attendees: await Promise.all(
            atts.map(async (a) => ({
              id: a.id,
              number: a.number,
              name: a.name,
              gender: a.gender,
              ageGroup: a.ageGroup,
              under18: a.under18,
              phone: a.phone,
              guardianName: a.guardianName,
              guardianPhone: a.guardianPhone,
              cancelledAt: a.cancelledAt,
              viewToken: await signToken({ p: 'view', sid: s.id, aid: a.id, exp }, c.env.TOKEN_SECRET),
            })),
          ),
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        };
      }),
  );

  return c.json({
    eventTitle: ev.title,
    unitName: unit.name,
    isOrphanedAdminAccess: !canManageUnitEvents(user.assignments, user.isSuperAdmin, unit),
    submissions: items,
  });
});

// Download CSV of registrations (UTF-8 BOM, formula-safe, audited)
manageRoutes.get('/events/:id/registrations.csv', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const eventId = c.req.param('id');

  const ev = await db.select().from(events).where(eq(events.id, eventId)).get();
  if (!ev) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  const unitRow = await db.select().from(units).where(eq(units.id, ev.unitId)).get();
  if (!unitRow) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');
  const unit: Unit = {
    id: unitRow.id,
    level: unitRow.level as UnitLevel,
    name: unitRow.name,
    parentId: unitRow.parentId,
    active: unitRow.active,
  };
  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot export registrations for this event.');
  }

  const occFilter = c.req.query('occ') || '';

  const rows = await db
    .select({
      name: attendees.name,
      gender: attendees.gender,
      ageGroup: attendees.ageGroup,
      phone: attendees.phone,
      subPhone: submissions.phone,
      church: submissions.churchLabel,
      number: attendees.number,
      status: submissions.status,
      cancelledAt: attendees.cancelledAt,
      feeKobo: submissions.feeKobo,
    })
    .from(attendees)
    .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
    .where(
      occFilter
        ? and(eq(submissions.eventId, eventId), eq(submissions.occurrenceKey, occFilter))
        : eq(submissions.eventId, eventId),
    );

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'csv_downloaded',
    targetType: 'event',
    targetId: eventId,
    details: `Exported ${rows.length} rows for ${ev.title}`,
  });

  const csv = buildCsv(
    ['Name', 'Gender', 'Age Group', 'Phone', 'Church', 'Number', 'Status', 'Amount'],
    rows.map((r) => [
      r.name,
      r.gender,
      r.ageGroup,
      formatPhoneForCsv(r.phone || r.subPhone),
      r.church || '',
      r.number,
      r.cancelledAt ? 'cancelled' : r.status,
      formatNaira(r.feeKobo),
    ]),
  );

  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="registrations-${slugify(ev.title)}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
});

// Download payment receipt (authorised leaders only, nosniff, private no-store)
manageRoutes.get('/submissions/:subId/receipt', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const sub = await db.select().from(submissions).where(eq(submissions.id, c.req.param('subId'))).get();
  if (!sub || !sub.receiptKey) return jsonError(c, 404, 'NOT_FOUND', 'Receipt not found.');

  const ev = await db.select().from(events).where(eq(events.id, sub.eventId)).get();
  const unitRow = ev ? await db.select().from(units).where(eq(units.id, ev.unitId)).get() : null;
  if (!ev || !unitRow) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const unit: Unit = {
    id: unitRow.id,
    level: unitRow.level as UnitLevel,
    name: unitRow.name,
    parentId: unitRow.parentId,
    active: unitRow.active,
  };
  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot open this receipt.');
  }

  const obj = await c.env.FILES.get(sub.receiptKey, { type: 'arrayBuffer' });
  if (!obj) return jsonError(c, 404, 'NOT_FOUND', 'Receipt file is no longer available.');

  const ext = sub.receiptContentType === 'application/pdf' ? 'pdf' : 'jpg';
  return new Response(obj, {
    status: 200,
    headers: {
      'Content-Type': sub.receiptContentType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="receipt-${sub.paymentRef}.${ext}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
});

// Organiser payment & status actions: approve | confirm_without_proof | reject | undo | reinstate | cancel
manageRoutes.post('/submissions/:subId/action', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const sub = await db.select().from(submissions).where(eq(submissions.id, c.req.param('subId'))).get();
  if (!sub) return jsonError(c, 404, 'NOT_FOUND', 'Registration not found.');

  const ev = await db.select().from(events).where(eq(events.id, sub.eventId)).get();
  const unitRow = ev ? await db.select().from(units).where(eq(units.id, ev.unitId)).get() : null;
  if (!ev || !unitRow) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const unit: Unit = {
    id: unitRow.id,
    level: unitRow.level as UnitLevel,
    name: unitRow.name,
    parentId: unitRow.parentId,
    active: unitRow.active,
  };
  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot modify this registration.');
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    action?: 'approve' | 'confirm_without_proof' | 'reject' | 'undo' | 'reinstate' | 'cancel';
    note?: string;
    attendeeId?: string;
  };
  const action = body.action;
  const note = (body.note ?? '').trim().slice(0, 300);
  const now = Date.now();
  const holdMs = (ev.regHoldHours ?? DEFAULT_HOLD_HOURS) * 60 * 60 * 1000;
  const newHold = Math.min(ev.startAt, now + holdMs);

  let newStatus = sub.status;
  let notifyTitle = '';
  let notifyBody = '';

  if (action === 'approve') {
    if (sub.status !== 'proof_submitted') {
      return jsonError(c, 409, 'CONFLICT', 'Only proof-submitted registrations can be approved.');
    }
    newStatus = 'confirmed';
    await db
      .update(submissions)
      .set({
        status: 'confirmed',
        previousStatus: sub.status,
        holdExpiresAt: null,
        reasonOrNote: note || null,
        updatedAt: now,
      })
      .where(eq(submissions.id, sub.id));
    notifyTitle = 'Payment confirmed';
    notifyBody = `Your ticket for ${ev.title} (${sub.paymentRef}) is now confirmed.`;
  } else if (action === 'confirm_without_proof') {
    if (!note) return jsonError(c, 400, 'VALIDATION_ERROR', 'Add a short note explaining why.');
    newStatus = 'confirmed';
    await db
      .update(submissions)
      .set({
        status: 'confirmed',
        previousStatus: sub.status,
        holdExpiresAt: null,
        reasonOrNote: note,
        updatedAt: now,
      })
      .where(eq(submissions.id, sub.id));
    notifyTitle = 'Registration confirmed';
    notifyBody = `Your registration for ${ev.title} (${sub.paymentRef}) is now confirmed.`;
  } else if (action === 'reject') {
    if (!note) return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter a reason for rejecting this proof.');
    newStatus = 'pending_payment';
    await db
      .update(submissions)
      .set({
        status: 'pending_payment',
        previousStatus: sub.status,
        holdExpiresAt: ev.regHoldHours ? newHold : null,
        reasonOrNote: note,
        updatedAt: now,
      })
      .where(eq(submissions.id, sub.id));
    notifyTitle = 'Payment proof rejected';
    notifyBody = `${ev.title} (${sub.paymentRef}): ${note}. Upload new proof to keep your place.`;
  } else if (action === 'undo') {
    if (sub.status !== 'confirmed') {
      return jsonError(c, 409, 'CONFLICT', 'Only confirmed registrations can be undone.');
    }
    const prev = sub.previousStatus || (sub.feeKobo > 0 ? 'proof_submitted' : 'confirmed');
    newStatus = prev;
    await db
      .update(submissions)
      .set({
        status: prev,
        holdExpiresAt: prev === 'pending_payment' && ev.regHoldHours ? newHold : null,
        reasonOrNote: note || 'Confirmation undone by organiser',
        updatedAt: now,
      })
      .where(eq(submissions.id, sub.id));
    notifyTitle = 'Confirmation reversed';
    notifyBody = `Your status for ${ev.title} (${sub.paymentRef}) was changed back to ${prev.replace('_', ' ')}.`;
  } else if (action === 'reinstate') {
    if (sub.status !== 'expired') {
      return jsonError(c, 409, 'CONFLICT', 'Only expired registrations can be reinstated.');
    }
    // Check capacity before reinstating
    if (ev.regCapacity !== null) {
      const liveRow = await db
        .select({ count: sql<number>`count(*)` })
        .from(attendees)
        .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
        .where(
          and(
            eq(submissions.eventId, ev.id),
            eq(submissions.occurrenceKey, sub.occurrenceKey),
            sql`${attendees.cancelledAt} IS NULL`,
            sql`(${submissions.status} IN ('confirmed', 'proof_submitted') OR (${submissions.status} = 'pending_payment' AND (${submissions.holdExpiresAt} IS NULL OR ${submissions.holdExpiresAt} > ${now})))`,
          ),
        )
        .get();
      const subAtts = await db
        .select({ count: sql<number>`count(*)` })
        .from(attendees)
        .where(and(eq(attendees.submissionId, sub.id), sql`${attendees.cancelledAt} IS NULL`))
        .get();
      if (Number(liveRow?.count ?? 0) + Number(subAtts?.count ?? 0) > ev.regCapacity) {
        return jsonError(c, 409, 'EVENT_FULL', 'Not enough places left to reinstate.');
      }
    }
    newStatus = 'pending_payment';
    await db
      .update(submissions)
      .set({
        status: 'pending_payment',
        holdExpiresAt: ev.regHoldHours ? newHold : null,
        reasonOrNote: note || 'Reinstated by organiser',
        updatedAt: now,
      })
      .where(eq(submissions.id, sub.id));
    notifyTitle = 'Registration reinstated';
    notifyBody = `Your reservation for ${ev.title} (${sub.paymentRef}) has been reinstated.`;
  } else if (action === 'cancel') {
    const wasPaidConfirmed = sub.status === 'confirmed' && sub.feeKobo > 0;
    if (body.attendeeId) {
      await db
        .update(attendees)
        .set({ cancelledAt: now, updatedAt: now })
        .where(and(eq(attendees.id, body.attendeeId), eq(attendees.submissionId, sub.id)));
      const activeLeft = await db
        .select({ count: sql<number>`count(*)` })
        .from(attendees)
        .where(and(eq(attendees.submissionId, sub.id), sql`${attendees.cancelledAt} IS NULL`))
        .get();
      const remaining = Number(activeLeft?.count ?? 0);
      if (remaining === 0) {
        newStatus = 'cancelled';
        await db
          .update(submissions)
          .set({
            status: 'cancelled',
            refundToArrange: wasPaidConfirmed,
            totalDueKobo: sub.status === 'confirmed' ? sub.totalDueKobo : 0,
            reasonOrNote: note || 'Cancelled by organiser',
            updatedAt: now,
          })
          .where(eq(submissions.id, sub.id));
      } else if (sub.status !== 'confirmed') {
        await db
          .update(submissions)
          .set({
            totalDueKobo: remaining * sub.feeKobo,
            updatedAt: now,
          })
          .where(eq(submissions.id, sub.id));
      } else if (wasPaidConfirmed) {
        await db
          .update(submissions)
          .set({ refundToArrange: true, updatedAt: now })
          .where(eq(submissions.id, sub.id));
      }
      notifyTitle = 'Attendee cancelled';
      notifyBody = `One attendee in ${sub.paymentRef} for ${ev.title} was cancelled by the organiser.`;
    } else {
      newStatus = 'cancelled';
      await db
        .update(submissions)
        .set({
          status: 'cancelled',
          refundToArrange: wasPaidConfirmed,
          reasonOrNote: note || 'Cancelled by organiser',
          updatedAt: now,
        })
        .where(eq(submissions.id, sub.id));
      await db
        .update(attendees)
        .set({ cancelledAt: now, updatedAt: now })
        .where(and(eq(attendees.submissionId, sub.id), sql`${attendees.cancelledAt} IS NULL`));
      notifyTitle = 'Registration cancelled';
      notifyBody = `Your registration for ${ev.title} (${sub.paymentRef}) was cancelled by the organiser.`;
    }
  } else {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid action.');
  }

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: `payment_${action}`,
    targetType: 'submission',
    targetId: sub.id,
    details: `${sub.paymentRef} -> ${newStatus}${note ? ` (${note})` : ''}`,
  });

  if (sub.userId) {
    await createNotification(db, {
      audienceType: 'person',
      audienceId: sub.userId,
      type: `reg_${action}`,
      title: notifyTitle,
      body: notifyBody,
      link: '/tickets',
    });
    await enqueueJob(db, {
      dedupeKey: `reg_act_push:${sub.id}:${action}:${now}`,
      type: 'payment_update',
      payload: {
        userId: sub.userId,
        title: notifyTitle,
        body: notifyBody,
        link: '/tickets',
      },
    });
  }
  if (sub.email) {
    await enqueueEmail(db, {
      dedupeKey: `reg_act:${sub.id}:${action}:${now}`,
      priority: 'transactional',
      toEmail: sub.email,
      subject: `${notifyTitle}: ${ev.title}`,
      htmlBody: renderEmailHtml({ title: notifyTitle, bodyParagraphs: [notifyBody] }),
      textBody: notifyBody,
    });
  }
  c.executionCtx.waitUntil(wakeSender(c.env.SENDER));

  return c.json({ ok: true, status: newStatus });
});

// Leader & Invitation management
manageRoutes.get('/leaders', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const allUnits = await getAllUnits(db);
  const unitMap = buildUnitMap(allUnits);
  const isAdmin = isMissionAdmin(user.assignments, user.isSuperAdmin);

  const manageableUnitIds = new Set<string>();
  for (const u of allUnits) {
    if (isAdmin && (u.level === 'zone' || u.level === 'district' || u.level === 'church')) {
      manageableUnitIds.add(u.id);
    } else if (user.isSuperAdmin && u.level === 'mission') {
      manageableUnitIds.add(u.id);
    } else if (
      u.level === 'church' &&
      user.assignments.some((a) => a.role === 'district_leader' && a.unitId === u.parentId)
    ) {
      manageableUnitIds.add(u.id);
    }
  }

  const allAsg = await db
    .select({
      id: assignments.id,
      unitId: assignments.unitId,
      userId: assignments.userId,
      role: assignments.role,
      title: assignments.title,
      createdAt: assignments.createdAt,
      email: userTable.email,
      name: userTable.name,
    })
    .from(assignments)
    .innerJoin(userTable, eq(assignments.userId, userTable.id));

  const allInv = await db
    .select()
    .from(invitations)
    .where(sql`${invitations.acceptedAt} IS NULL`);

  return c.json({
    manageableUnits: allUnits.filter((u) => manageableUnitIds.has(u.id) && u.active),
    assignments: allAsg
      .filter((a) => manageableUnitIds.has(a.unitId))
      .map((a) => {
        const u = unitMap.get(a.unitId);
        return {
          ...a,
          unitName: u?.name ?? '',
          unitLevel: u?.level ?? 'church',
        };
      }),
    invitations: allInv
      .filter((i) => manageableUnitIds.has(i.unitId))
      .map((i) => {
        const u = unitMap.get(i.unitId);
        return {
          id: i.id,
          unitId: i.unitId,
          unitName: u?.name ?? '',
          unitLevel: u?.level ?? 'church',
          role: i.role,
          title: i.title,
          email: i.email,
          expiresAt: i.expiresAt,
          token: i.token,
          createdAt: i.createdAt,
        };
      }),
  });
});

manageRoutes.post('/leaders', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const parsed = v.safeParse(leaderInviteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check leader details.');
  }

  const allUnits = await getAllUnits(db);
  const unitMap = buildUnitMap(allUnits);
  const targetUnit = unitMap.get(parsed.output.unitId);
  if (!targetUnit) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');

  if (
    !canAssignRole(
      user.assignments,
      user.isSuperAdmin,
      parsed.output.role,
      targetUnit,
      unitMap,
    )
  ) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot assign this role for that unit.');
  }

  const now = Date.now();
  const targetUser = await db
    .select()
    .from(userTable)
    .where(eq(userTable.email, parsed.output.email))
    .get();

  if (targetUser) {
    await db.insert(assignments).values({
      id: randomId('asg'),
      unitId: targetUnit.id,
      userId: targetUser.id,
      role: parsed.output.role,
      title: parsed.output.title || null,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });

    await createNotification(db, {
      audienceType: 'person',
      audienceId: targetUser.id,
      type: 'role_assigned',
      title: 'Leadership role assigned',
      body: `You are now ${roleLabel(parsed.output.role)} for ${targetUnit.name}.`,
      link: '/manage',
    });

    await enqueueEmail(db, {
      dedupeKey: `role_asg:${targetUser.id}:${targetUnit.id}:${now}`,
      priority: 'transactional',
      toEmail: targetUser.email,
      subject: `Leadership role assigned: ${targetUnit.name}`,
      htmlBody: renderEmailHtml({
        title: 'Leadership role assigned',
        bodyParagraphs: [
          `You have been assigned as ${roleLabel(parsed.output.role)} for ${targetUnit.name}.`,
          'Sign in to open the Manage tab and publish events.',
        ],
        ctaLabel: 'Open AY Events',
        ctaUrl: `${c.get('origin')}/manage`,
      }),
      textBody: `You have been assigned as ${roleLabel(parsed.output.role)} for ${targetUnit.name}.`,
    });

    await writeAudit(db, {
      actorUserId: user.id,
      actorLabel: user.email,
      action: 'leader_assigned',
      targetType: 'assignment',
      targetId: targetUser.id,
      details: `${targetUser.email} as ${parsed.output.role} for ${targetUnit.name}`,
    });

    c.executionCtx.waitUntil(wakeSender(c.env.SENDER));
    return c.json({ ok: true, immediate: true });
  }

  const token = randomId('inv');
  const expiresAt = now + INVITATION_VALID_DAYS * 86400000;
  await db.insert(invitations).values({
    id: randomId('invi'),
    unitId: targetUnit.id,
    email: parsed.output.email,
    role: parsed.output.role,
    title: parsed.output.title || null,
    token,
    expiresAt,
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
  });

  const inviteUrl = `${c.get('origin')}/sign-in?invite=${token}`;
  await enqueueEmail(db, {
    dedupeKey: `invite:${token}`,
    priority: 'transactional',
    toEmail: parsed.output.email,
    subject: `Leader invitation: ${targetUnit.name}`,
    htmlBody: renderEmailHtml({
      title: 'Leader invitation',
      bodyParagraphs: [
        `You have been invited as ${roleLabel(parsed.output.role)} for ${targetUnit.name}.`,
        `This invitation expires in ${INVITATION_VALID_DAYS} days.`,
      ],
      ctaLabel: 'Accept invitation',
      ctaUrl: inviteUrl,
    }),
    textBody: `You are invited as ${roleLabel(parsed.output.role)} for ${targetUnit.name}. Open: ${inviteUrl}`,
  });

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'leader_invited',
    targetType: 'invitation',
    targetId: token,
    details: `${parsed.output.email} as ${parsed.output.role} for ${targetUnit.name}`,
  });

  c.executionCtx.waitUntil(wakeSender(c.env.SENDER));
  return c.json({ ok: true, immediate: false, inviteUrl });
});

manageRoutes.delete('/leaders/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const asg = await db.select().from(assignments).where(eq(assignments.id, c.req.param('id'))).get();
  if (!asg) return jsonError(c, 404, 'NOT_FOUND', 'Assignment not found.');

  const allUnits = await getAllUnits(db);
  const unitMap = buildUnitMap(allUnits);
  const targetUnit = unitMap.get(asg.unitId);
  if (
    !targetUnit ||
    !canRemoveRole(
      user.assignments,
      user.isSuperAdmin,
      asg.role as LeaderRole,
      targetUnit,
      unitMap,
    )
  ) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot remove this role.');
  }

  await db.delete(assignments).where(eq(assignments.id, asg.id));
  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'leader_removed',
    targetType: 'assignment',
    targetId: asg.id,
    details: `Removed ${asg.role} on ${targetUnit.name}`,
  });
  return c.json({ ok: true });
});

manageRoutes.delete('/invitations/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const inv = await db.select().from(invitations).where(eq(invitations.id, c.req.param('id'))).get();
  if (!inv) return jsonError(c, 404, 'NOT_FOUND', 'Invitation not found.');

  const allUnits = await getAllUnits(db);
  const unitMap = buildUnitMap(allUnits);
  const targetUnit = unitMap.get(inv.unitId);
  if (
    !targetUnit ||
    !canRemoveRole(
      user.assignments,
      user.isSuperAdmin,
      inv.role as LeaderRole,
      targetUnit,
      unitMap,
    )
  ) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot revoke this invitation.');
  }

  await db.delete(invitations).where(eq(invitations.id, inv.id));
  return c.json({ ok: true });
});