import { and, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { canEditBankAccount, getPublishableUnits, isMissionAdmin } from '../../../shared/permissions';
import { bankAccountSchema } from '../../../shared/schemas';
import { jsonError, type AppEnv } from '../../auth/middleware';
import { chunkArray } from '../../db';
import { assignments, events, submissions, units } from '../../db/schema';
import { writeAudit } from '../../services/audit';
import { loadEventsWithFamiliesAndExceptions, mapManagedEvent } from '../../services/events';
import { storeFlyer } from '../../services/files';
import { createNotification } from '../../services/notify';
import { getAllUnits, toUnit } from './shared';

async function loadPendingProofCounts(
  db: AppEnv['Variables']['db'],
  eventIds: ReadonlyArray<string>,
): Promise<Map<string, number>> {
  const pendingMap = new Map<string, number>();
  for (const chunk of chunkArray(eventIds)) {
    const pendingRows = await db
      .select({
        eventId: submissions.eventId,
        count: sql<number>`count(*)`,
      })
      .from(submissions)
      .where(and(inArray(submissions.eventId, chunk), eq(submissions.status, 'proof_submitted')))
      .groupBy(submissions.eventId);
    for (const r of pendingRows) {
      pendingMap.set(r.eventId, Number(r.count));
    }
  }
  return pendingMap;
}

export const overviewRoutes = new Hono<AppEnv>();

// Leader dashboard: units I can publish for, my events, and orphaned unit events (for admins)
overviewRoutes.get('/overview', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const allUnits = await getAllUnits(db);
  const unitMap = new Map(allUnits.map((u) => [u.id, u]));
  const admin = isMissionAdmin(user.assignments, user.isSuperAdmin);
  const publishable = getPublishableUnits(user.assignments, user.isSuperAdmin, allUnits);
  const unitIds = publishable.map((u) => u.id);
  const unitIdSet = new Set(unitIds);

  const unitRows: Array<typeof units.$inferSelect> = [];
  for (const chunk of chunkArray(unitIds)) {
    const batch = await db.select().from(units).where(inArray(units.id, chunk));
    unitRows.push(...batch);
  }

  const evRows: Array<typeof events.$inferSelect> = [];
  for (const chunk of chunkArray(unitIds)) {
    const batch = await db.select().from(events).where(inArray(events.unitId, chunk));
    evRows.push(...batch);
  }
  evRows.sort((a, b) => b.updatedAt - a.updatedAt);

  const orphanedEvRows: Array<typeof events.$inferSelect> = [];
  if (admin) {
    const activeLeaderRows = await db
      .selectDistinct({ unitId: assignments.unitId })
      .from(assignments);
    const unitsWithLeaders = new Set(activeLeaderRows.map((r) => r.unitId));
    const orphanedUnitIds = allUnits
      .filter((u) => !unitIdSet.has(u.id) && (!u.active || !unitsWithLeaders.has(u.id)))
      .map((u) => u.id);

    for (const chunk of chunkArray(orphanedUnitIds)) {
      const batch = await db.select().from(events).where(inArray(events.unitId, chunk));
      orphanedEvRows.push(...batch);
    }
    orphanedEvRows.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  const allLoadedRows = [...evRows, ...orphanedEvRows];
  const rel = await loadEventsWithFamiliesAndExceptions(db, allLoadedRows);
  const mapList = (rows: ReadonlyArray<typeof events.$inferSelect>) =>
    rows
      .map((ev) => {
        const r = rel.get(ev.id);
        return r ? mapManagedEvent(ev, r.fam, r.excs) : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

  const managed = mapList(evRows);
  const orphanedManaged = mapList(orphanedEvRows);
  const pendingMap = await loadPendingProofCounts(
    db,
    allLoadedRows.map((e) => e.id),
  );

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
    orphanedEvents: orphanedManaged.map((ev) => {
      const u = unitMap.get(ev.unitId);
      return {
        ...ev,
        unitName: u?.name ?? '',
        unitActive: u?.active ?? false,
        pendingProofCount: pendingMap.get(ev.id) ?? 0,
      };
    }),
  });
});

// Upload event flyer JPEG (<= 200 KB)
overviewRoutes.post('/flyer', async (c) => {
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
overviewRoutes.put('/units/:unitId/bank', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const unitId = c.req.param('unitId');
  const unitRow = await db.select().from(units).where(eq(units.id, unitId)).get();
  if (!unitRow) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');

  const unit = toUnit(unitRow);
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