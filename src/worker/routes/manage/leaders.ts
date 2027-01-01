import { and, eq, gt, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { INVITATION_VALID_DAYS } from '../../../shared/constants';
import {
  buildUnitMap,
  canAssignRole,
  canRemoveRole,
  isMissionAdmin,
  roleLabel,
} from '../../../shared/permissions';
import { leaderInviteSchema } from '../../../shared/schemas';
import type { LeaderRole } from '../../../shared/types';
import { jsonError, type AppEnv } from '../../auth/middleware';
import { assignments, invitations, user as userTable } from '../../db/schema';
import { writeAudit } from '../../services/audit';
import { randomId } from '../../services/crypto';
import { enqueueEmail, renderEmailHtml } from '../../services/email';
import { createNotification, wakeSender } from '../../services/notify';
import { getAllUnits } from './shared';

export const leaderRoutes = new Hono<AppEnv>();

// Leader & Invitation management
leaderRoutes.get('/leaders', async (c) => {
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
    .where(and(isNull(invitations.acceptedAt), gt(invitations.expiresAt, Date.now())));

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

leaderRoutes.post('/leaders', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const parsed = v.safeParse(leaderInviteSchema, await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      parsed.issues[0]?.message || 'Check leader details.',
    );
  }

  const allUnits = await getAllUnits(db);
  const unitMap = buildUnitMap(allUnits);
  const targetUnit = unitMap.get(parsed.output.unitId);
  if (!targetUnit) return jsonError(c, 404, 'NOT_FOUND', 'Unit not found.');

  if (!targetUnit.active) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Cannot assign a leader to an inactive unit.');
  }

  if (
    !canAssignRole(user.assignments, user.isSuperAdmin, parsed.output.role, targetUnit, unitMap)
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
    const existingAssignment = await db
      .select({ id: assignments.id })
      .from(assignments)
      .where(
        and(
          eq(assignments.unitId, targetUnit.id),
          eq(assignments.userId, targetUser.id),
          eq(assignments.role, parsed.output.role),
        ),
      )
      .get();

    if (existingAssignment) {
      return jsonError(
        c,
        409,
        'CONFLICT',
        'This person already has that role for this unit.',
      );
    }

    try {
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
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed')) {
        return jsonError(
          c,
          409,
          'CONFLICT',
          'This person already has that role for this unit.',
        );
      }
      throw err;
    }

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

  const existingInvite = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        eq(invitations.unitId, targetUnit.id),
        eq(invitations.email, parsed.output.email),
        eq(invitations.role, parsed.output.role),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, now),
      ),
    )
    .get();

  if (existingInvite) {
    return jsonError(
      c,
      409,
      'CONFLICT',
      'A pending invitation already exists for this email and role.',
    );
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

leaderRoutes.delete('/leaders/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const asg = await db
    .select()
    .from(assignments)
    .where(eq(assignments.id, c.req.param('id')))
    .get();
  if (!asg) return jsonError(c, 404, 'NOT_FOUND', 'Assignment not found.');

  const allUnits = await getAllUnits(db);
  const unitMap = buildUnitMap(allUnits);
  const targetUnit = unitMap.get(asg.unitId);
  if (
    !targetUnit ||
    !canRemoveRole(user.assignments, user.isSuperAdmin, asg.role as LeaderRole, targetUnit, unitMap)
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

leaderRoutes.delete('/invitations/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const inv = await db
    .select()
    .from(invitations)
    .where(eq(invitations.id, c.req.param('id')))
    .get();
  if (!inv) return jsonError(c, 404, 'NOT_FOUND', 'Invitation not found.');

  const allUnits = await getAllUnits(db);
  const unitMap = buildUnitMap(allUnits);
  const targetUnit = unitMap.get(inv.unitId);
  if (
    !targetUnit ||
    !canRemoveRole(user.assignments, user.isSuperAdmin, inv.role as LeaderRole, targetUnit, unitMap)
  ) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot revoke this invitation.');
  }

  await db.delete(invitations).where(eq(invitations.id, inv.id));

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'invitation_revoked',
    targetType: 'invitation',
    targetId: inv.id,
    details: `Revoked ${inv.role} invite for ${inv.email} on ${targetUnit.name}`,
  });

  return c.json({ ok: true });
});