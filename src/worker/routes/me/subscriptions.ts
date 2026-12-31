import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { followSchema, pushSubSchema } from '../../../shared/schemas';
import { jsonError, requireAuth, type AppEnv } from '../../auth/middleware';
import { assignments, follows, invitations, pushSubscriptions } from '../../db/schema';
import { writeAudit } from '../../services/audit';
import { randomId } from '../../services/crypto';

export const subscriptionRoutes = new Hono<AppEnv>();

subscriptionRoutes.get('/follows', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const deviceId = c.req.query('deviceId') || '';

  if (!user && !deviceId) return c.json({ familyIds: [] });

  const rows = user
    ? await db
        .select({ familyId: follows.familyId })
        .from(follows)
        .where(eq(follows.userId, user.id))
    : await db
        .select({ familyId: follows.familyId })
        .from(follows)
        .where(eq(follows.deviceId, deviceId));

  return c.json({ familyIds: Array.from(new Set(rows.map((r) => r.familyId))) });
});

subscriptionRoutes.post('/follows', async (c) => {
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

subscriptionRoutes.delete('/follows', async (c) => {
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

subscriptionRoutes.post('/push-subscriptions', async (c) => {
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

subscriptionRoutes.delete('/push-subscriptions', async (c) => {
  const db = c.get('db');
  const endpoint = c.req.query('endpoint') || '';
  if (!endpoint) return jsonError(c, 400, 'VALIDATION_ERROR', 'Missing endpoint.');
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  return c.json({ ok: true });
});

subscriptionRoutes.post('/invitations/:token/accept', requireAuth, async (c) => {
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