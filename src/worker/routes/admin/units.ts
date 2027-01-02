import { eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { UNIT_LEVEL_LABELS } from '../../../shared/constants';
import {
  buildUnitMap,
  EXPECTED_PARENT_LEVEL,
  getAncestorIds,
} from '../../../shared/permissions';
import { unitWriteSchema } from '../../../shared/schemas';
import type { Unit, UnitLevel } from '../../../shared/types';
import { jsonError, type AppEnv } from '../../auth/middleware';
import { assignments, units } from '../../db/schema';
import { writeAudit } from '../../services/audit';
import { randomId } from '../../services/crypto';
import { refreshCatalogue } from '../../services/notify';

export const unitAdminRoutes = new Hono<AppEnv>();

function parseCsvRow(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function toUnitList(rows: ReadonlyArray<typeof units.$inferSelect>): Unit[] {
  return rows.map((u) => ({
    id: u.id,
    level: u.level as UnitLevel,
    name: u.name,
    parentId: u.parentId,
    active: u.active,
  }));
}

function validateUnitParent(
  allUnits: ReadonlyArray<Unit>,
  params: {
    id?: string;
    level: UnitLevel;
    parentId: string | null;
    requireActiveParent: boolean;
  },
):
  | { ok: true }
  | { ok: false; status: 400 | 409; code: 'VALIDATION_ERROR' | 'CONFLICT'; message: string } {
  const { id, level, parentId, requireActiveParent } = params;
  const expectedParentLevel = EXPECTED_PARENT_LEVEL[level];

  if (expectedParentLevel === null) {
    if (parentId !== null) {
      return {
        ok: false,
        status: 400,
        code: 'VALIDATION_ERROR',
        message: `${UNIT_LEVEL_LABELS[level]} cannot have a parent unit.`,
      };
    }
    return { ok: true };
  }

  if (!parentId) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: `Select a parent ${UNIT_LEVEL_LABELS[expectedParentLevel].toLowerCase()}.`,
    };
  }

  if (id && parentId === id) {
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message: 'A unit cannot be its own parent.',
    };
  }

  const unitMap = buildUnitMap(allUnits);
  const parent = unitMap.get(parentId);
  if (!parent) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Selected parent unit does not exist.',
    };
  }

  if (parent.level !== expectedParentLevel) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: `Parent for a ${UNIT_LEVEL_LABELS[level].toLowerCase()} must be a ${UNIT_LEVEL_LABELS[expectedParentLevel].toLowerCase()}.`,
    };
  }

  if (requireActiveParent && !parent.active) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Selected parent unit is inactive.',
    };
  }

  if (id && getAncestorIds(parentId, unitMap).has(id)) {
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message: 'This parent choice would create a cycle in the unit hierarchy.',
    };
  }

  return { ok: true };
}

// Units CRUD (deactivated, never deleted)
unitAdminRoutes.get('/units', async (c) => {
  const db = c.get('db');
  const rows = await db.select().from(units);
  const leaderCounts = await db
    .select({ unitId: assignments.unitId, count: sql<number>`count(*)` })
    .from(assignments)
    .groupBy(assignments.unitId);
  const countMap = new Map(leaderCounts.map((r) => [r.unitId, Number(r.count)]));

  return c.json({
    units: rows.map((u) => ({
      id: u.id,
      level: u.level,
      name: u.name,
      parentId: u.parentId,
      active: u.active,
      bankName: u.bankName,
      accountName: u.accountName,
      accountNumber: u.accountNumber,
      activeLeaderCount: countMap.get(u.id) ?? 0,
      updatedAt: u.updatedAt,
    })),
  });
});

unitAdminRoutes.post('/units', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const parsed = v.safeParse(unitWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check unit fields.');
  }

  const allRows = await db.select().from(units);
  const parentCheck = validateUnitParent(toUnitList(allRows), {
    level: parsed.output.level,
    parentId: parsed.output.parentId,
    requireActiveParent: true,
  });
  if (!parentCheck.ok) {
    return jsonError(c, parentCheck.status, parentCheck.code, parentCheck.message);
  }

  const now = Date.now();
  const id = randomId('unit');
  await db.insert(units).values({
    id,
    level: parsed.output.level,
    name: parsed.output.name,
    parentId: parsed.output.parentId,
    active: parsed.output.active,
    createdAt: now,
    updatedAt: now,
  });

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'unit_created',
    targetType: 'unit',
    targetId: id,
    details: `${parsed.output.level}: ${parsed.output.name}`,
  });

  c.executionCtx.waitUntil(refreshCatalogue(c.env.CATALOGUE));
  return c.json({ id }, 201);
});

unitAdminRoutes.put('/units/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const allRows = await db.select().from(units);
  const existing = allRows.find((u) => u.id === id);
  if (!existing) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');

  const parsed = v.safeParse(unitWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check unit fields.');
  }

  if (parsed.output.level !== existing.level) {
    return jsonError(c, 409, 'CONFLICT', 'A unit level cannot be changed.');
  }

  const parentCheck = validateUnitParent(toUnitList(allRows), {
    id,
    level: existing.level as UnitLevel,
    parentId: parsed.output.parentId,
    requireActiveParent: parsed.output.parentId !== existing.parentId,
  });
  if (!parentCheck.ok) {
    return jsonError(c, parentCheck.status, parentCheck.code, parentCheck.message);
  }

  await db
    .update(units)
    .set({
      name: parsed.output.name,
      parentId: parsed.output.parentId,
      active: parsed.output.active,
      updatedAt: Date.now(),
    })
    .where(eq(units.id, id));

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'unit_updated',
    targetType: 'unit',
    targetId: id,
    details: `${parsed.output.name} (active=${parsed.output.active})`,
  });

  c.executionCtx.waitUntil(refreshCatalogue(c.env.CATALOGUE));
  return c.json({ ok: true });
});

// Import zones, districts, churches from CSV (`zone,district,church`)
unitAdminRoutes.post('/units/import-csv', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const body = (await c.req.json().catch(() => ({}))) as { csv?: string };
  const csv = (body.csv ?? '').trim();
  if (!csv) return jsonError(c, 400, 'VALIDATION_ERROR', 'Paste or choose a CSV file.');

  const mission = await db.select().from(units).where(eq(units.level, 'mission')).get();
  if (!mission) return jsonError(c, 400, 'VALIDATION_ERROR', 'Mission root unit not found.');

  const existing = await db.select().from(units);
  const lines = csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const now = Date.now();
  const toInsert: Array<{
    id: string;
    level: 'zone' | 'district' | 'church';
    name: string;
    parentId: string;
    createdAt: number;
    updatedAt: number;
  }> = [];

  const ensureUnit = (
    level: 'zone' | 'district' | 'church',
    name: string,
    parentId: string,
    idPrefix: 'zn' | 'ds' | 'ch',
  ) => {
    const found = existing.find(
      (u) =>
        u.level === level &&
        u.parentId === parentId &&
        u.name.toLowerCase() === name.toLowerCase(),
    );
    if (found) return found;

    const row: typeof units.$inferSelect = {
      id: randomId(idPrefix),
      level,
      name,
      parentId,
      bankName: null,
      accountName: null,
      accountNumber: null,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    existing.push(row);
    toInsert.push({
      id: row.id,
      level,
      name,
      parentId,
      createdAt: now,
      updatedAt: now,
    });
    return row;
  };

  let skippedInactive = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (i === 0 && /^zone\s*,\s*district\s*,\s*church$/i.test(line)) continue;
    const parts = parseCsvRow(line);
    const zoneName = parts[0] || '';
    const districtName = parts[1] || '';
    const churchName = parts[2] || '';
    if (!zoneName) continue;

    const zone = ensureUnit('zone', zoneName, mission.id, 'zn');
    if (!zone.active) {
      skippedInactive++;
      continue;
    }
    if (!districtName) continue;

    const district = ensureUnit('district', districtName, zone.id, 'ds');
    if (!district.active) {
      skippedInactive++;
      continue;
    }
    if (!churchName) continue;

    ensureUnit('church', churchName, district.id, 'ch');
  }

  const created = toInsert.length;
  const rawDb = c.env.DB;
  const batchStmts: D1PreparedStatement[] = [];

  if (created > 0) {
    batchStmts.push(
      rawDb
        .prepare(
          `INSERT INTO units (
             id, level, name, parent_id, bank_name, account_name, account_number, active, created_at, updated_at
           )
           SELECT
             json_extract(value, '$.id'),
             json_extract(value, '$.level'),
             json_extract(value, '$.name'),
             json_extract(value, '$.parentId'),
             NULL,
             NULL,
             NULL,
             1,
             json_extract(value, '$.createdAt'),
             json_extract(value, '$.updatedAt')
           FROM json_each(?)`,
        )
        .bind(JSON.stringify(toInsert)),
    );
  }

  batchStmts.push(
    rawDb
      .prepare(
        `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
         VALUES (?, ?, ?, 'units_csv_imported', 'unit', ?, ?, ?)`,
      )
      .bind(randomId('aud'), user.id, user.email, mission.id, `Created ${created} units from CSV`, now),
  );

  await rawDb.batch(batchStmts);

  c.executionCtx.waitUntil(refreshCatalogue(c.env.CATALOGUE));
  return c.json({ ok: true, created, ...(skippedInactive > 0 ? { skippedInactive } : {}) });
});