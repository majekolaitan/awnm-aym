import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { categoryWriteSchema } from '../../../shared/schemas';
import { jsonError, type AppEnv } from '../../auth/middleware';
import { categories } from '../../db/schema';
import { writeAudit } from '../../services/audit';
import { randomId } from '../../services/crypto';
import { refreshCatalogue } from '../../services/notify';

export const categoryAdminRoutes = new Hono<AppEnv>();

// Categories CRUD
categoryAdminRoutes.get('/categories', async (c) => {
  const db = c.get('db');
  const rows = await db.select().from(categories);
  return c.json({ categories: rows.sort((a, b) => a.sortOrder - b.sortOrder) });
});

categoryAdminRoutes.post('/categories', async (c) => {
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

categoryAdminRoutes.put('/categories/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const parsed = v.safeParse(categoryWriteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(c, 400, 'VALIDATION_ERROR', parsed.issues[0]?.message || 'Check category.');
  }
  const updated = await db
    .update(categories)
    .set({
      name: parsed.output.name,
      colour: parsed.output.colour,
      active: parsed.output.active,
      updatedAt: Date.now(),
    })
    .where(eq(categories.id, id))
    .returning({ id: categories.id })
    .get();
  if (!updated) {
    return jsonError(c, 404, 'NOT_FOUND', 'Category not found.');
  }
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