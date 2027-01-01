import { and, eq, or, sql } from 'drizzle-orm';
import { getDefaultFeedUnitIds } from '../../../shared/permissions';
import type { Unit, UnitLevel } from '../../../shared/types';
import type { AppDb } from '../../db';
import {
  assignments,
  follows,
  profiles,
  pushSubscriptions,
  submissions,
  units,
} from '../../db/schema';

export interface PushTarget {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface PushTargetWithUser extends PushTarget {
  userId: string | null;
}

export interface JobTargetPayload {
  eventId?: string;
  familyId?: string;
  unitId?: string;
  userId?: string;
  occurrenceKey?: string;
  cancelledAt?: number;
}

export interface PushPageOptions {
  afterId?: string;
  limit: number;
}

export interface PushPageResult {
  targets: PushTarget[];
  hasMore: boolean;
}

function paginateById(targets: PushTarget[], opts: PushPageOptions): PushPageResult {
  const afterId = opts.afterId ?? '';
  const filtered = afterId ? targets.filter((t) => t.id > afterId) : targets;
  filtered.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    targets: filtered.slice(0, opts.limit),
    hasMore: filtered.length > opts.limit,
  };
}

async function filterByPref(
  db: AppDb,
  rows: PushTargetWithUser[],
  prefKey: 'prefReminders' | 'prefNewEvents' | 'prefChanges' | 'prefPayments' | null,
): Promise<PushTarget[]> {
  if (!prefKey || rows.length === 0) {
    return rows.map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth }));
  }
  const prefRows = await db.select().from(profiles);
  const prefMap = new Map(prefRows.map((p) => [p.userId, p]));
  return rows
    .filter((r) => {
      if (!r.userId) return true; // Guest push opt-ins always receive subscribed notifications
      const p = prefMap.get(r.userId);
      return p ? p[prefKey] : true;
    })
    .map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth }));
}

export async function findTargetPushSubscriptions(
  db: AppDb,
  jobType: string,
  payload: JobTargetPayload,
  page: PushPageOptions,
): Promise<PushPageResult> {
  if (jobType === 'reminder' || jobType === 'event_changed') {
    const seenEndpoints = new Set<string>();
    const out: PushTargetWithUser[] = [];

    if (payload.familyId) {
      const followerRows = await db
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
          userId: pushSubscriptions.userId,
        })
        .from(follows)
        .innerJoin(
          pushSubscriptions,
          or(
            and(sql`${follows.userId} IS NOT NULL`, eq(follows.userId, pushSubscriptions.userId)),
            and(
              sql`${follows.deviceId} IS NOT NULL`,
              eq(follows.deviceId, pushSubscriptions.deviceId),
            ),
          ),
        )
        .where(eq(follows.familyId, payload.familyId));

      for (const r of followerRows) {
        if (!seenEndpoints.has(r.endpoint)) {
          seenEndpoints.add(r.endpoint);
          out.push(r);
        }
      }
    }

    if (payload.eventId) {
      const statusClause =
        jobType === 'event_changed' && typeof payload.cancelledAt === 'number'
          ? sql`(${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed') OR (${submissions.status} = 'cancelled' AND ${submissions.updatedAt} = ${payload.cancelledAt}))`
          : sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`;

      const regRows = await db
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
          userId: pushSubscriptions.userId,
        })
        .from(submissions)
        .innerJoin(pushSubscriptions, eq(submissions.userId, pushSubscriptions.userId))
        .where(
          payload.occurrenceKey
            ? and(
                eq(submissions.eventId, payload.eventId),
                eq(submissions.occurrenceKey, payload.occurrenceKey),
                statusClause,
              )
            : and(eq(submissions.eventId, payload.eventId), statusClause),
        );

      for (const r of regRows) {
        if (!seenEndpoints.has(r.endpoint)) {
          seenEndpoints.add(r.endpoint);
          out.push(r);
        }
      }
    }

    return paginateById(
      await filterByPref(db, out, jobType === 'reminder' ? 'prefReminders' : 'prefChanges'),
      page,
    );
  }

  if (jobType === 'new_event_push' && payload.unitId) {
    const allUnits = (await db.select().from(units)).map((u) => ({
      id: u.id,
      level: u.level as UnitLevel,
      name: u.name,
      parentId: u.parentId,
      active: u.active,
    })) as Unit[];
    const allProfiles = await db.select().from(profiles);
    const allAssignments = await db.select().from(assignments);
    const assignByUser = new Map<string, typeof allAssignments>();
    for (const a of allAssignments) {
      const list = assignByUser.get(a.userId) ?? [];
      list.push(a);
      assignByUser.set(a.userId, list);
    }

    const eligibleUserIds = new Set<string>();
    for (const p of allProfiles) {
      if (!p.prefNewEvents) continue;
      const feed = getDefaultFeedUnitIds(
        allUnits,
        p.districtId,
        p.churchId,
        (assignByUser.get(p.userId) ?? []).map((a) => ({
          unitId: a.unitId,
          role: a.role as 'church_leader' | 'district_leader' | 'zonal_leader' | 'mission_admin',
        })),
        false,
      );
      if (feed.has(payload.unitId)) eligibleUserIds.add(p.userId);
    }

    const subs = await db
      .select({
        id: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
        userId: pushSubscriptions.userId,
      })
      .from(pushSubscriptions);

    return paginateById(
      subs
        .filter((s) => s.userId !== null && eligibleUserIds.has(s.userId))
        .map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth })),
      page,
    );
  }

  if (jobType === 'proof_submitted' && payload.unitId) {
    const rows = await db
      .select({
        id: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
        userId: pushSubscriptions.userId,
      })
      .from(assignments)
      .innerJoin(pushSubscriptions, eq(assignments.userId, pushSubscriptions.userId))
      .where(eq(assignments.unitId, payload.unitId));
    return paginateById(await filterByPref(db, rows, 'prefPayments'), page);
  }

  if (jobType === 'event_bank_changed' && payload.eventId) {
    const rows = await db
      .select({
        id: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
        userId: pushSubscriptions.userId,
      })
      .from(submissions)
      .innerJoin(pushSubscriptions, eq(submissions.userId, pushSubscriptions.userId))
      .where(
        and(eq(submissions.eventId, payload.eventId), eq(submissions.status, 'pending_payment')),
      );
    return paginateById(await filterByPref(db, rows, 'prefPayments'), page);
  }

  if (
    (jobType === 'person_push' ||
      jobType === 'hold_warning' ||
      jobType === 'hold_expired' ||
      jobType === 'payment_update') &&
    payload.userId
  ) {
    const rows = await db
      .select({
        id: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
        userId: pushSubscriptions.userId,
      })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, payload.userId));
    return paginateById(await filterByPref(db, rows, 'prefPayments'), page);
  }

  return { targets: [], hasMore: false };
}