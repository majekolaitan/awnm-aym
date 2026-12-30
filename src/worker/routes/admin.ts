import { desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import {
  CATALOGUE_GZIP_LIMIT_BYTES,
  DEFAULT_HOLD_HOURS,
  EMAIL_LIMIT_CODES,
  KV_TOTAL_LIMIT_BYTES,
} from '../../shared/constants';
import { categoryWriteSchema, unitWriteSchema } from '../../shared/schemas';
import { jsonError, requireAdmin, type AppEnv } from '../auth/middleware';
import {
  assignments,
  auditLog,
  categories,
  events,
  jobs,
  submissions,
  units,
  usageCounters,
  user as userTable,
} from '../db/schema';
import { writeAudit } from '../services/audit';
import { randomId, utcDayKey } from '../services/crypto';
import { enqueueEmail, getDailyEmailCounts, renderEmailHtml } from '../services/email';
import { getKvBytesUsed } from '../services/files';
import { createNotification, refreshCatalogue, wakeSender } from '../services/notify';

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', requireAdmin);

// Units CRUD (deactivated, never deleted)
adminRoutes.get('/units', async (c) => {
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

adminRoutes.post('/units', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const parsed = v.safeParse(unitWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check unit fields.');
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

adminRoutes.put('/units/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const existing = await db.select().from(units).where(eq(units.id, id)).get();
  if (!existing) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');

  const parsed = v.safeParse(unitWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check unit fields.');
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
adminRoutes.post('/units/import-csv', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const body = (await c.req.json().catch(() => ({}))) as { csv?: string };
  const csv = (body.csv ?? '').trim();
  if (!csv) return jsonError(c, 400, 'VALIDATION_ERROR', 'Paste or choose a CSV file.');

  const mission = await db.select().from(units).where(eq(units.level, 'mission')).get();
  if (!mission) return jsonError(c, 400, 'VALIDATION_ERROR', 'Mission root unit not found.');

  const existing = await db.select().from(units);
  const findBy = (level: string, name: string, parentId: string) =>
    existing.find(
      (u) =>
        u.level === level &&
        u.parentId === parentId &&
        u.name.toLowerCase() === name.toLowerCase(),
    );

  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let created = 0;
  const now = Date.now();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (i === 0 && /^zone\s*,\s*district\s*,\s*church$/i.test(line)) continue;
    const parts = line.split(',').map((p) => p.trim().replace(/^"|"$/g, ''));
    const zoneName = parts[0] || '';
    const districtName = parts[1] || '';
    const churchName = parts[2] || '';
    if (!zoneName) continue;

    let zone = findBy('zone', zoneName, mission.id);
    if (!zone) {
      const zRow = {
        id: randomId('zn'),
        level: 'zone',
        name: zoneName,
        parentId: mission.id,
        bankName: null,
        accountName: null,
        accountNumber: null,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(units).values(zRow);
      existing.push(zRow);
      zone = zRow;
      created++;
    }

    if (!districtName) continue;
    let district = findBy('district', districtName, zone.id);
    if (!district) {
      const dRow = {
        id: randomId('ds'),
        level: 'district',
        name: districtName,
        parentId: zone.id,
        bankName: null,
        accountName: null,
        accountNumber: null,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(units).values(dRow);
      existing.push(dRow);
      district = dRow;
      created++;
    }

    if (!churchName) continue;
    let church = findBy('church', churchName, district.id);
    if (!church) {
      const cRow = {
        id: randomId('ch'),
        level: 'church',
        name: churchName,
        parentId: district.id,
        bankName: null,
        accountName: null,
        accountNumber: null,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(units).values(cRow);
      existing.push(cRow);
      church = cRow;
      created++;
    }
  }

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'units_csv_imported',
    targetType: 'unit',
    targetId: mission.id,
    details: `Created ${created} units from CSV`,
  });

  c.executionCtx.waitUntil(refreshCatalogue(c.env.CATALOGUE));
  return c.json({ ok: true, created });
});

// Categories CRUD
adminRoutes.get('/categories', async (c) => {
  const db = c.get('db');
  const rows = await db.select().from(categories);
  return c.json({ categories: rows.sort((a, b) => a.sortOrder - b.sortOrder) });
});

adminRoutes.post('/categories', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const parsed = v.safeParse(categoryWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check category.');
  }
  const now = Date.now();
  const id = randomId('cat');
  await db.insert(categories).values({
    id,
    name: parsed.output.name,
    colour: parsed.output.colour,
    active: parsed.output.active,
    sortOrder: parsed.output.sortOrder ?? 99,
    createdAt: now,
    updatedAt: now,
  });
  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'category_created',
    targetType: 'category',
    targetId: id,
    details: `${parsed.output.name} (${parsed.output.colour})`,
  });
  c.executionCtx.waitUntil(refreshCatalogue(c.env.CATALOGUE));
  return c.json({ id }, 201);
});

adminRoutes.put('/categories/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const parsed = v.safeParse(categoryWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check category.');
  }
  await db
    .update(categories)
    .set({
      name: parsed.output.name,
      colour: parsed.output.colour,
      active: parsed.output.active,
      updatedAt: Date.now(),
    })
    .where(eq(categories.id, id));
  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'category_updated',
    targetType: 'category',
    targetId: id,
    details: `${parsed.output.name} (${parsed.output.colour}, active=${parsed.output.active})`,
  });
  c.executionCtx.waitUntil(refreshCatalogue(c.env.CATALOGUE));
  return c.json({ ok: true });
});

// Hide or unhide any event (D9; unhide grants unpaid registrations a fresh full hold)
adminRoutes.post('/events/:id/hide', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as { hidden?: boolean; reason?: string };

  const ev = await db.select().from(events).where(eq(events.id, id)).get();
  if (!ev) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const now = Date.now();
  const hide = body.hidden !== false;
  const reason = (body.reason ?? '').trim().slice(0, 300);

  if (hide && !reason) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide a reason for hiding this event.');
  }

  await db
    .update(events)
    .set({
      status: hide ? 'hidden' : 'published',
      hiddenReason: hide ? reason : null,
      version: ev.version + 1,
      updatedAt: now,
    })
    .where(eq(events.id, id));

  if (!hide && ev.regHoldHours) {
    const newHold = Math.min(ev.startAt, now + (ev.regHoldHours || DEFAULT_HOLD_HOURS) * 3600000);
    await db
      .update(submissions)
      .set({ holdExpiresAt: newHold, updatedAt: now })
      .where(sql`${submissions.eventId} = ${id} AND ${submissions.status} = 'pending_payment'`);
  }

  await createNotification(db, {
    audienceType: 'unit_leaders',
    audienceId: ev.unitId,
    type: hide ? 'event_hidden' : 'event_unhidden',
    title: hide ? `Event hidden: ${ev.title}` : `Event restored: ${ev.title}`,
    body: hide ? reason : 'This event is visible again.',
    link: `/manage/events/${ev.id}`,
  });

  // Email unit leaders when an event is hidden or unhidden (Spec §12)
  const leaderEmails = await db
    .select({ email: userTable.email })
    .from(assignments)
    .innerJoin(userTable, eq(assignments.userId, userTable.id))
    .where(eq(assignments.unitId, ev.unitId));
  for (const leader of leaderEmails) {
    const subject = hide ? `Event hidden: ${ev.title}` : `Event restored: ${ev.title}`;
    const msg = hide
      ? `Your event "${ev.title}" was hidden by a Mission admin. Reason: ${reason}`
      : `Your event "${ev.title}" is visible again. Unpaid registrations received a fresh payment hold.`;
    await enqueueEmail(db, {
      dedupeKey: `ev_vis:${ev.id}:${hide ? 'hide' : 'unhide'}:${leader.email}:${now}`,
      priority: 'transactional',
      toEmail: leader.email,
      subject,
      htmlBody: renderEmailHtml({
        title: subject,
        bodyParagraphs: [msg],
        ctaLabel: 'Open Manage',
        ctaUrl: `${c.get('origin')}/manage/events/${ev.id}`,
      }),
      textBody: msg,
    });
  }

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: hide ? 'event_hidden' : 'event_unhidden',
    targetType: 'event',
    targetId: id,
    details: hide ? reason : 'Restored by Mission admin',
  });

  c.executionCtx.waitUntil(
    (async () => {
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );
  return c.json({ ok: true });
});

// Audit log (latest 200)
adminRoutes.get('/audit', async (c) => {
  const db = c.get('db');
  const rows = await db
    .select()
    .from(auditLog)
    .orderBy(desc(auditLog.createdAt))
    .limit(200);
  return c.json({ entries: rows });
});

// Usage limits panel (amber at 70%, red at 90%)
adminRoutes.get('/usage', async (c) => {
  const db = c.get('db');
  const day = utcDayKey();
  const emails = await getDailyEmailCounts(db, day);
  const kvBytesUsed = await getKvBytesUsed(db);

  const catStub = c.env.CATALOGUE.get(c.env.CATALOGUE.idFromName('singleton'));
  const catRes = await catStub.fetch('https://internal/stats');
  const catStats = (await catRes.json().catch(() => ({ gzipBytes: 0 }))) as { gzipBytes: number };

  const failedRow = await db
    .select({ count: sql<number>`count(*)` })
    .from(jobs)
    .where(sql`${jobs.doneAt} IS NULL AND ${jobs.attempts} >= 3`)
    .get();

  const lastRunRow = await db
    .select({ value: usageCounters.value })
    .from(usageCounters)
    .where(sql`${usageCounters.day} = 'global' AND ${usageCounters.counter} = 'last_job_run_at'`)
    .get();

  return c.json({
    day,
    emailsSentToday: emails.total,
    emailsLimit: EMAIL_LIMIT_CODES,
    codesSentToday: emails.codes,
    kvBytesUsed,
    kvBytesLimit: KV_TOTAL_LIMIT_BYTES,
    catalogueBytes: catStats.gzipBytes ?? 0,
    catalogueBytesLimit: CATALOGUE_GZIP_LIMIT_BYTES,
    failedJobsCount: Number(failedRow?.count ?? 0),
    lastJobRunAt: lastRunRow?.value ?? null,
  });
});
