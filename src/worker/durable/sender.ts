import { DurableObject } from 'cloudflare:workers';
import { getDb } from '../db';
import { usageCounters } from '../db/schema';
import type { Env } from '../env';
import { utcDayKey } from '../services/crypto';
import { runRetentionSweep } from '../services/retention';
import { processEmailBatch, processJobsBatch } from './sender/dispatch';
import {
  createDueReminders,
  expireOverdueHolds,
  sendHoldExpiryWarnings,
} from './sender/schedules';

export class SenderDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/wake' && request.method === 'POST') {
      await this.ctx.storage.setAlarm(Date.now() + 250);
      return Response.json({ ok: true });
    }
    return new Response('Not found', { status: 404 });
  }

  override async alarm(): Promise<void> {
    const db = getDb(this.env.DB);
    const now = Date.now();
    let hasMoreWork = false;

    // 1. Expire unpaid holds past holdExpiresAt (skip hidden events)
    const moreExpired = await expireOverdueHolds(db, now);
    if (moreExpired) hasMoreWork = true;

    // 2. Warn holders with holds >= 24h ending within 12h
    const moreWarnings = await sendHoldExpiryWarnings(db, now);
    if (moreWarnings) hasMoreWork = true;

    // 3. Process due reminder creation for upcoming occurrences (next 8 days)
    const moreReminders = await createDueReminders(db, this.ctx.storage, now);
    if (moreReminders) hasMoreWork = true;

    // 4. Process up to PUSH_BATCH_SIZE queued push notifications for 1 job
    const moreJobs = await processJobsBatch(this.env, db, now);
    if (moreJobs) hasMoreWork = true;

    // 5. Process up to EMAIL_BATCH_SIZE queued emails respecting daily caps and backoff
    const emailResult = await processEmailBatch(this.env, db, this.env.DB, now);
    if (emailResult.hasMoreImmediate) hasMoreWork = true;

    // 6. Run retention sweep once per UTC day
    const day = utcDayKey(now);
    const lastSweep = await this.ctx.storage.get<string>('lastRetentionDay');
    if (lastSweep !== day) {
      await runRetentionSweep(db, this.env.FILES, now);
      await this.ctx.storage.put('lastRetentionDay', day);
    }

    // Track last run time
    await db
      .insert(usageCounters)
      .values({ day: 'global', counter: 'last_job_run_at', value: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [usageCounters.day, usageCounters.counter],
        set: { value: now, updatedAt: now },
      });

    if (hasMoreWork) {
      await this.ctx.storage.setAlarm(Date.now() + 1000);
    } else if (emailResult.nextAlarmAt !== null) {
      await this.ctx.storage.setAlarm(emailResult.nextAlarmAt);
    }
  }
}