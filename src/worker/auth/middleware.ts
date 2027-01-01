import { eq, sql } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import {
  isMissionAdmin as checkMissionAdmin,
  isAnyLeader as checkAnyLeader,
} from '../../shared/permissions';
import type { AssignmentView, ErrorCode, UnitLevel } from '../../shared/types';
import { getDb, type AppDb } from '../db';
import { appRateLimits, assignments, units } from '../db/schema';
import type { Env } from '../env';
import { createAuth } from './index';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  isSuperAdmin: boolean;
  assignments: AssignmentView[];
}

export interface AppVariables {
  db: AppDb;
  user: AuthUser | null;
  clientIp: string;
  origin: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

export function jsonError(
  c: Context<AppEnv>,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503 | 500,
  code: ErrorCode,
  message: string,
  fields?: Record<string, string>,
): Response {
  return c.json(
    {
      error: {
        code,
        message,
        ...(fields ? { fields } : {}),
      },
    },
    status,
  );
}

export const attachContext: MiddlewareHandler<AppEnv> = createMiddleware<AppEnv>(
  async (c, next) => {
    const db = getDb(c.env.DB);
    const url = new URL(c.req.url);
    const fwdHost = c.req.header('X-Forwarded-Host');
    const fwdProto = c.req.header('X-Forwarded-Proto') || 'http';
    const isLocalDev = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    const origin =
      isLocalDev && fwdHost && /^localhost(:\d+)?$/.test(fwdHost)
        ? `${fwdProto}://${fwdHost}`
        : url.origin;
    const ip = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';

    c.set('db', db);
    c.set('origin', origin);
    c.set('clientIp', ip);
    c.set('user', null);

    // Only check Better Auth session when a cookie is present to stay well under 10ms CPU
    const cookieHeader = c.req.header('Cookie');
    if (cookieHeader && cookieHeader.includes('better-auth')) {
      try {
        const auth = createAuth(c.env, origin);
        const sess = await auth.api.getSession({ headers: c.req.raw.headers });
        if (sess?.user) {
          const email = sess.user.email.trim().toLowerCase();
          const superEmail = (c.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
          const isSuperAdmin = Boolean(superEmail && email === superEmail);

          const rows = await db
            .select({
              id: assignments.id,
              unitId: assignments.unitId,
              unitName: units.name,
              unitLevel: units.level,
              role: assignments.role,
              title: assignments.title,
              createdAt: assignments.createdAt,
            })
            .from(assignments)
            .innerJoin(units, eq(assignments.unitId, units.id))
            .where(eq(assignments.userId, sess.user.id));

          c.set('user', {
            id: sess.user.id,
            email,
            name: sess.user.name,
            emailVerified: sess.user.emailVerified,
            isSuperAdmin,
            assignments: rows.map((r) => ({
              id: r.id,
              unitId: r.unitId,
              unitName: r.unitName,
              unitLevel: r.unitLevel as UnitLevel,
              role: r.role as AssignmentView['role'],
              title: r.title,
              createdAt: r.createdAt,
            })),
          });
        }
      } catch {
        c.set('user', null);
      }
    }

    await next();
  },
);

export const requireSameOrigin: MiddlewareHandler<AppEnv> = createMiddleware<AppEnv>(
  async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      await next();
      return;
    }
    const reqOrigin = c.req.header('Origin');
    const expected = c.get('origin');
    if (!reqOrigin || reqOrigin !== expected) {
      return jsonError(c, 403, 'FORBIDDEN', 'Cross-origin request denied.');
    }
    await next();
  },
);

export const requireAuth: MiddlewareHandler<AppEnv> = createMiddleware<AppEnv>(
  async (c, next) => {
    if (!c.get('user')) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Please sign in to continue.');
    }
    await next();
  },
);

export const requireLeader: MiddlewareHandler<AppEnv> = createMiddleware<AppEnv>(
  async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Please sign in to continue.');
    }
    if (!checkAnyLeader(user.assignments, user.isSuperAdmin)) {
      return jsonError(c, 403, 'FORBIDDEN', 'Leader access is required.');
    }
    await next();
  },
);

export const requireAdmin: MiddlewareHandler<AppEnv> = createMiddleware<AppEnv>(
  async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Please sign in to continue.');
    }
    if (!checkMissionAdmin(user.assignments, user.isSuperAdmin)) {
      return jsonError(c, 403, 'FORBIDDEN', 'Mission admin access is required.');
    }
    await next();
  },
);

export async function checkRateLimit(
  db: AppDb,
  key: string,
  limit: number,
  windowMs: number,
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const now = Date.now();
  const row = await db
    .insert(appRateLimits)
    .values({ key, count: 1, windowStart: now })
    .onConflictDoUpdate({
      target: appRateLimits.key,
      set: {
        count: sql<number>`CASE
          WHEN ${now} - ${appRateLimits.windowStart} >= ${windowMs} THEN 1
          WHEN ${appRateLimits.count} <= ${limit} THEN ${appRateLimits.count} + 1
          ELSE ${appRateLimits.count}
        END`,
        windowStart: sql<number>`CASE
          WHEN ${now} - ${appRateLimits.windowStart} >= ${windowMs} THEN ${now}
          ELSE ${appRateLimits.windowStart}
        END`,
      },
    })
    .returning({
      count: appRateLimits.count,
      windowStart: appRateLimits.windowStart,
    })
    .get();

  if (!row) {
    return { allowed: false, retryAfterSec: Math.ceil(windowMs / 1000) };
  }

  if (row.count > limit) {
    const remainingMs = Math.max(1000, windowMs - (now - row.windowStart));
    return { allowed: false, retryAfterSec: Math.ceil(remainingMs / 1000) };
  }

  return { allowed: true, retryAfterSec: 0 };
}
