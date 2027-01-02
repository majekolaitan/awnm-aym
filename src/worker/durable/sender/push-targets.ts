import { and, asc, eq, gt, gte, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { getDefaultFeedUnitIds } from '../../../shared/permissions';
import type { Unit, UnitLevel } from '../../../shared/types';
import { chunkArray, type AppDb } from '../../db';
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
  cutoffOccurrenceKey?: string;
  cancelledAt?: number;
  missionAdmins?: boolean;
}

export interface PushPageOptions {
  afterId?: string;
  limit: number;
}

export interface PushPageResult {
  targets: PushTarget[];
  hasMore: boolean;
  nextCursorId?: string;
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
  const userIds = Array.from(
    new Set(rows.map((r) => r.userId).filter((id): id is string => id !== null)),
  );
  const prefMap = new Map<string, boolean>();
  for (const chunk of chunkArray(userIds)) {
    const prefRows = await db
      .select({ userId: profiles.userId, pref: profiles[prefKey] })
      .from(profiles)
      .where(inArray(profiles.userId, chunk));
    for (const p of prefRows) {
      prefMap.set(p.userId, p.pref);
    }
  }
  return rows
    .filter((r) => {
      if (!r.userId) return true; // Guest push opt-ins always receive subscribed notifications
      return prefMap.get(r.userId) ?? true;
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
            : payload.cutoffOccurrenceKey
              ? and(
                  eq(submissions.eventId, payload.eventId),
                  gte(submissions.occurrenceKey, payload.cutoffOccurrenceKey),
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
    const scanLimit = Math.max(page.limit * 5, 50);
    const scanned = await db
      .select({
        id: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
        userId: pushSubscriptions.userId,
      })
      .from(pushSubscriptions)
      .where(
        page.afterId
          ? and(isNotNull(pushSubscriptions.userId), gt(pushSubscriptions.id, page.afterId))
          : isNotNull(pushSubscriptions.userId),
      )
      .orderBy(asc(pushSubscriptions.id))
      .limit(scanLimit + 1);

    const hasMoreScanned = scanned.length > scanLimit;
    const windowRows = scanned.slice(0, scanLimit);
    if (windowRows.length === 0) {
      return { targets: [], hasMore: false };
    }

    const userIds = Array.from(
      new Set(windowRows.map((s) => s.userId).filter((id): id is string => id !== null)),
    );

    const allUnits = (await db.select().from(units)).map((u) => ({
      id: u.id,
      level: u.level as UnitLevel,
      name: u.name,
      parentId: u.parentId,
      active: u.active,
    })) as Unit[];

    const profMap = new Map<string, { prefNewEvents: boolean; districtId: string; churchId: string | null }>();
    const assignByUser = new Map<
      string,
      Array<{ unitId: string; role: 'church_leader' | 'district_leader' | 'zonal_leader' | 'mission_admin' }>
    >();

    for (const chunk of chunkArray(userIds)) {
      const pRows = await db
        .select({
          userId: profiles.userId,
          prefNewEvents: profiles.prefNewEvents,
          districtId: profiles.districtId,
          churchId: profiles.churchId,
        })
        .from(profiles)
        .where(inArray(profiles.userId, chunk));
      for (const p of pRows) profMap.set(p.userId, p);

      const aRows = await db
        .select({
          userId: assignments.userId,
          unitId: assignments.unitId,
          role: assignments.role,
        })
        .from(assignments)
        .where(inArray(assignments.userId, chunk));
      for (const a of aRows) {
        const list = assignByUser.get(a.userId) ?? [];
        list.push({
          unitId: a.unitId,
          role: a.role as 'church_leader' | 'district_leader' | 'zonal_leader' | 'mission_admin',
        });
        assignByUser.set(a.userId, list);
      }
    }

    const targets: PushTarget[] = [];
    let lastCheckedId: string | undefined;
    let hitTargetCap = false;

    for (const sub of windowRows) {
      lastCheckedId = sub.id;
      const p = sub.userId ? profMap.get(sub.userId) : undefined;
      if (!p || !p.prefNewEvents) continue;
      const feed = getDefaultFeedUnitIds(
        allUnits,
        p.districtId,
        p.churchId,
        assignByUser.get(sub.userId!) ?? [],
        false,
      );
      if (!feed.has(payload.unitId)) continue;

      targets.push({ id: sub.id, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth });
      if (targets.length >= page.limit) {
        hitTargetCap = true;
        break;
      }
    }

    const hasRemainingInWindow = hitTargetCap && lastCheckedId !== windowRows[windowRows.length - 1]?.id;
    return {
      targets,
      hasMore: hasRemainingInWindow || hasMoreScanned,
      nextCursorId: lastCheckedId,
    };
  }

  if (jobType === 'proof_submitted' && (payload.unitId || payload.missionAdmins)) {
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
      .where(
        payload.missionAdmins
          ? eq(assignments.role, 'mission_admin')
          : eq(assignments.unitId, payload.unitId!),
      );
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