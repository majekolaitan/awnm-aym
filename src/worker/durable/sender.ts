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
    let nextAlarmAt: number | null = null;

    // 1. Run retention sweep once per UTC day in its own subrequest budget
    const day = utcDayKey(now);
    const lastSweep = await this.ctx.storage.get<string>('lastRetentionDay');
    if (lastSweep !== day) {
      try {
        const moreRetention = await runRetentionSweep(db, this.env.FILES, now);
        if (!moreRetention) {
          await this.ctx.storage.put('lastRetentionDay', day);
        }
        hasMoreWork = true; // Follow up in 1s for next retention batch or queued pushes/emails
      } catch (err) {
        console.error('SenderDO retention sweep failed:', err);
      }
    } else {
      // 2. Expire unpaid holds past holdExpiresAt (skip hidden events)
      try {
        if (await expireOverdueHolds(db, now)) hasMoreWork = true;
      } catch (err) {
        console.error('SenderDO expireOverdueHolds failed:', err);
      }

      // 3. Warn holders with holds >= 24h ending within 12h
      try {
        if (await sendHoldExpiryWarnings(db, now)) hasMoreWork = true;
      } catch (err) {
        console.error('SenderDO sendHoldExpiryWarnings failed:', err);
      }

      // 4. Process due reminder creation for upcoming occurrences (next 8 days)
      try {
        if (await createDueReminders(db, this.env.DB, this.ctx.storage, now)) {
          hasMoreWork = true;
        }
      } catch (err) {
        console.error('SenderDO createDueReminders failed:', err);
      }

      // 5. Process up to PUSH_BATCH_SIZE queued push notifications for 1 job
      try {
        if (await processJobsBatch(this.env, db, now)) hasMoreWork = true;
      } catch (err) {
        console.error('SenderDO processJobsBatch failed:', err);
      }

      // 6. Process up to EMAIL_BATCH_SIZE queued emails respecting daily caps and backoff
      try {
        const emailResult = await processEmailBatch(this.env, db, this.env.DB, now);
        if (emailResult.hasMoreImmediate) hasMoreWork = true;
        nextAlarmAt = emailResult.nextAlarmAt;
      } catch (err) {
        console.error('SenderDO processEmailBatch failed:', err);
      }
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
    } else if (nextAlarmAt !== null) {
      await this.ctx.storage.setAlarm(nextAlarmAt);
    }
  }
}