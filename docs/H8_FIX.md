**Mostly fixed — the 1-second cap loop and max-attempt limit are already fixed, but retry backoff and explicit quota-reset scheduling are still missing.**

Checking the current code in `src/worker/durable/sender/dispatch.ts`:
- **Already fixed:**
  - `MAX_EMAIL_ATTEMPTS = 5` is enforced.
  - Daily quota is checked up front (`if (counts.total >= EMAIL_LIMIT_TRANSACTIONAL) return false;`).
  - When `counts.total >= EMAIL_LIMIT_OTHER`, `pendingConditions` restricts selection to `'transactional'` only.
  - The end of `processEmailBatch` returns `false` when capped instead of looping via `continue`.
- **Still missing:**
  - **No retry backoff:** A failed email is immediately eligible again on the next 1-second alarm, exhausting all 5 attempts in ~5 seconds during a transient Brevo outage (and if every email in a batch fails while more are queued, it keeps re-arming every second).
  - **No explicit quota-reset alarm:** When capped, it returns `false` without scheduling an alarm for the next UTC midnight reset.

---

### Fix (no schema migration required)

#### 1. `src/worker/durable/sender/dispatch.ts`

Add backoff constants (using the existing `attempts` and `updated_at` columns), `BatchResult`, and `nextUtcMidnightMs`:

```ts
const EMAIL_BATCH_SIZE = 5;
const MAX_EMAIL_ATTEMPTS = 5;
const IN_FLIGHT_MARKER = 'in_flight';
const EMAIL_BACKOFF_MS = [
  60 * 1000, // after 1st failure: 1 min
  5 * 60 * 1000, // after 2nd failure: 5 min
  15 * 60 * 1000, // after 3rd failure: 15 min
  60 * 60 * 1000, // after 4th failure: 1 hour
] as const;

export interface EmailBatchResult {
  hasMoreImmediate: boolean;
  nextAlarmAt: number | null;
}

function nextUtcMidnightMs(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 5);
}
```

Update `processEmailBatch` return type and logic:

1. Return `EmailBatchResult` when capped up front:
```ts
export async function processEmailBatch(
  env: Env,
  db: AppDb,
  rawDb: D1Database,
  now: number,
): Promise<EmailBatchResult> {
  // 1. Drop stale queued emails older than 72 hours
  await db
    .update(emailQueue)
    .set({ droppedAt: now, updatedAt: now })
    .where(
      and(isNull(emailQueue.sentAt), isNull(emailQueue.droppedAt), lte(emailQueue.expiresAt, now)),
    );

  // 2. Check daily email quota ONCE for the entire batch
  const day = utcDayKey(now);
  const counts = await getDailyEmailCounts(db, day);
  if (counts.total >= EMAIL_LIMIT_TRANSACTIONAL) {
    return { hasMoreImmediate: false, nextAlarmAt: nextUtcMidnightMs(now) };
  }
  const canSendOther = counts.total < EMAIL_LIMIT_OTHER;
```

2. Add the exponential backoff filter to `pendingConditions`:
```ts
  const pendingConditions = [
    isNull(emailQueue.sentAt),
    isNull(emailQueue.droppedAt),
    lt(emailQueue.attempts, MAX_EMAIL_ATTEMPTS),
    or(isNull(emailQueue.lastError), sql`${emailQueue.lastError} != ${IN_FLIGHT_MARKER}`),
    sql`(
      ${emailQueue.attempts} = 0
      OR ${emailQueue.updatedAt} <= ${now} - CASE ${emailQueue.attempts}
        WHEN 1 THEN ${EMAIL_BACKOFF_MS[0]}
        WHEN 2 THEN ${EMAIL_BACKOFF_MS[1]}
        WHEN 3 THEN ${EMAIL_BACKOFF_MS[2]}
        ELSE ${EMAIL_BACKOFF_MS[3]}
      END
    )`,
  ];
```

3. Update the early returns when `candidates` / `claimed` are empty:
```ts
  if (candidates.length === 0) {
    return { hasMoreImmediate: false, nextAlarmAt: null };
  }
```

```ts
  if (claimed.length === 0) {
    return { hasMoreImmediate: hasMoreCandidates, nextAlarmAt: null };
  }
```

4. Preserve `updated_at` for deferred rows (so quota deferral doesn't reset any existing backoff timer):
```ts
  if (deferredIds.length > 0) {
    const defPlaceholders = deferredIds.map(() => '?').join(', ');
    finishStmts.push(
      rawDb
        .prepare(
          `UPDATE email_queue
           SET attempts = MAX(0, attempts - 1), last_error = NULL
           WHERE id IN (${defPlaceholders})`,
        )
        .bind(...deferredIds),
    );
  }
```

5. Replace the final return block so caps schedule the next UTC midnight reset and all-failure batches back off instead of re-arming in 1 second:
```ts
  if (projectedTotal >= EMAIL_LIMIT_TRANSACTIONAL) {
    return { hasMoreImmediate: false, nextAlarmAt: nextUtcMidnightMs(finishNow) };
  }

  // If every email in the batch failed, back off instead of hammering Brevo every second
  if (sentIds.length === 0 && failedUpdates.length > 0) {
    return { hasMoreImmediate: false, nextAlarmAt: finishNow + EMAIL_BACKOFF_MS[0] };
  }

  if (projectedTotal >= EMAIL_LIMIT_OTHER) {
    if (hasMoreCandidates && nextCandidate?.priority === 'transactional') {
      return { hasMoreImmediate: true, nextAlarmAt: null };
    }
    return {
      hasMoreImmediate: false,
      nextAlarmAt: deferredIds.length > 0 || hasMoreCandidates ? nextUtcMidnightMs(finishNow) : null,
    };
  }

  return { hasMoreImmediate: hasMoreCandidates, nextAlarmAt: null };
```

---

#### 2. `src/worker/durable/sender.ts`

Use `emailResult.hasMoreImmediate` and `emailResult.nextAlarmAt` when scheduling the next alarm:

```ts
    // 5. Process up to EMAIL_BATCH_SIZE queued emails respecting daily caps and backoff
    const emailResult = await processEmailBatch(this.env, db, this.env.DB, now);
    if (emailResult.hasMoreImmediate) hasMoreWork = true;
```

```ts
    if (hasMoreWork) {
      await this.ctx.storage.setAlarm(Date.now() + 1000);
    } else if (emailResult.nextAlarmAt !== null) {
      await this.ctx.storage.setAlarm(emailResult.nextAlarmAt);
    }
```

---

### Notes
- No D1 migration is required because backoff reuses `attempts` and `updated_at`.
- Failed emails retry at `1m -> 5m -> 15m -> 1h` and stop permanently after `MAX_EMAIL_ATTEMPTS` (5).
- Note that the 5-minute cron still calls `/wake` so push reminders, hold expiry, and daily retention keep running while email sending is capped or backed off; the capped check returns immediately after a single `getDailyEmailCounts` query.