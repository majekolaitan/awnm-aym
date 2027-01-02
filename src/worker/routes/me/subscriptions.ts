import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { followSchema, pushSubSchema } from '../../../shared/schemas';
import { checkRateLimit, jsonError, requireAuth, type AppEnv } from '../../auth/middleware';
import {
  assignments,
  eventFamilies,
  follows,
  invitations,
  pushSubscriptions,
} from '../../db/schema';
import { writeAudit } from '../../services/audit';
import { randomId } from '../../services/crypto';
import { isAllowedPushEndpoint } from '../../services/push';

const MAX_FOLLOWS_PER_OWNER = 100;
const HOUR_MS = 60 * 60 * 1000;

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
  const ip = c.get('clientIp');

  const rl = await checkRateLimit(
    db,
    user ? `follow_u:${user.id}` : `follow_ip:${ip}`,
    user ? 60 : 30,
    HOUR_MS,
  );
  if (!rl.allowed) {
    return jsonError(c, 429, 'RATE_LIMITED', 'Too many follow updates. Try again later.');
  }

  const parsed = v.safeParse(followSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid follow request.');

  const { familyId, deviceId } = parsed.output;
  if (!user && !deviceId) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Sign in or enable notifications on this device.');
  }

  const fam = await db
    .select({ id: eventFamilies.id })
    .from(eventFamilies)
    .where(eq(eventFamilies.id, familyId))
    .get();
  if (!fam) {
    return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  }

  const existing = user
    ? await db
        .select({ id: follows.id })
        .from(follows)
        .where(and(eq(follows.familyId, familyId), eq(follows.userId, user.id)))
        .get()
    : await db
        .select({ id: follows.id })
        .from(follows)
        .where(and(eq(follows.familyId, familyId), eq(follows.deviceId, deviceId!)))
        .get();

  if (!existing) {
    const countRow = user
      ? await db
          .select({ count: sql<number>`count(*)` })
          .from(follows)
          .where(eq(follows.userId, user.id))
          .get()
      : await db
          .select({ count: sql<number>`count(*)` })
          .from(follows)
          .where(eq(follows.deviceId, deviceId!))
          .get();

    if (Number(countRow?.count ?? 0) >= MAX_FOLLOWS_PER_OWNER) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        `You can follow up to ${MAX_FOLLOWS_PER_OWNER} events at a time.`,
      );
    }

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
  const ip = c.get('clientIp');

  const rl = await checkRateLimit(
    db,
    user ? `push_u:${user.id}` : `push_ip:${ip}`,
    20,
    HOUR_MS,
  );
  if (!rl.allowed) {
    return jsonError(c, 429, 'RATE_LIMITED', 'Too many notification updates. Try again later.');
  }

  const parsed = v.safeParse(pushSubSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid push subscription.');

  if (!isAllowedPushEndpoint(parsed.output.endpoint)) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      'Unsupported push notification service endpoint.',
    );
  }

  const now = Date.now();
  const existing = await db
    .select({ id: pushSubscriptions.id, userId: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, parsed.output.endpoint))
    .get();

  if (existing && !user && existing.userId !== null) {
    return jsonError(c, 403, 'FORBIDDEN', 'Sign in to update this push subscription.');
  }

  if (existing) {
    await db
      .update(pushSubscriptions)
      .set({
        p256dh: parsed.output.keys.p256dh,
        auth: parsed.output.keys.auth,
        userId: user?.id ?? null,
        deviceId: parsed.output.deviceId ?? null,
        updatedAt: now,
      })
      .where(eq(pushSubscriptions.id, existing.id));
  } else {
    await db.insert(pushSubscriptions).values({
      id: randomId('ps'),
      endpoint: parsed.output.endpoint,
      p256dh: parsed.output.keys.p256dh,
      auth: parsed.output.keys.auth,
      userId: user?.id ?? null,
      deviceId: parsed.output.deviceId ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }
  return c.json({ ok: true });
});

subscriptionRoutes.delete('/push-subscriptions', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const ip = c.get('clientIp');

  const rl = await checkRateLimit(
    db,
    user ? `push_del_u:${user.id}` : `push_del_ip:${ip}`,
    30,
    HOUR_MS,
  );
  if (!rl.allowed) {
    return jsonError(c, 429, 'RATE_LIMITED', 'Too many requests. Try again later.');
  }

  const endpoint = c.req.query('endpoint') || '';
  const deviceId = c.req.query('deviceId') || '';
  if (!endpoint) return jsonError(c, 400, 'VALIDATION_ERROR', 'Missing endpoint.');

  if (user) {
    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.endpoint, endpoint),
          or(eq(pushSubscriptions.userId, user.id), isNull(pushSubscriptions.userId)),
        ),
      );
  } else if (deviceId) {
    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.endpoint, endpoint),
          isNull(pushSubscriptions.userId),
          eq(pushSubscriptions.deviceId, deviceId),
        ),
      );
  } else {
    return jsonError(c, 401, 'UNAUTHORIZED', 'Sign in or provide deviceId to unsubscribe.');
  }
  return c.json({ ok: true });
});

subscriptionRoutes.post('/invitations/:token/accept', requireAuth, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const token = c.req.param('token');
  const now = Date.now();

  const inv = await db.select().from(invitations).where(eq(invitations.token, token)).get();
  if (!inv) {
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

  if (inv.acceptedAt) {
    if (existingRole) {
      return c.json({ ok: true, alreadyAccepted: true });
    }
    return jsonError(c, 409, 'CONFLICT', 'This invitation has already been used.');
  }

  if (inv.expiresAt < now) {
    return jsonError(c, 404, 'NOT_FOUND', 'This invitation is invalid or has expired.');
  }

  if (!existingRole) {
    await db
      .insert(assignments)
      .values({
        id: randomId('asg'),
        unitId: inv.unitId,
        userId: user.id,
        role: inv.role,
        title: inv.title,
        createdBy: inv.createdBy,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: [assignments.unitId, assignments.userId, assignments.role],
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