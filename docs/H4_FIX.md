**Partially — H4 still exists on the "this and following" split path, and the bank comparison is still duplicated.**

Checking the current files:
- **`PUT /events/:id` (`crud.ts`)** calls `notifyEventBankChanged` (only when `existing.status === 'published'`, so editing bank details on a `hidden` event skips alerts).
- **`POST /events/:id/split` (`series.ts`), Branch 1 (`splitDate <= firstDateKey`, whole series)** *does* already call `notifyEventBankChanged`.
- **`POST /events/:id/split` (`series.ts`), Branch 2 (`splitDate > firstDateKey`, this and following)** **does not check or notify at all** when creating `newEventId` and moving future `pending_payment` submissions to it.
- Both `crud.ts` and `series.ts` duplicate the 3-field `bankChanged` comparison, and call `notifyEventBankChanged` as a separate batch after the update instead of atomically inside the write batch.

---

### Fix: Single atomic helper used by every write path

#### 1. `src/worker/routes/manage/event-notifications.ts`

Import `BankAccount`:

```ts
import type { BankAccount, Unit } from '../../../shared/types';
```

Replace `notifyEventBankChanged` with `hasEventBankChanged` + `buildEventBankChangedStatementsIfChanged` (building SQL statements that run inside the caller's atomic `rawDb.batch(...)`, matching `buildEventScheduleChangedStatements`):

```ts
export function hasEventBankChanged(
  existing: Pick<
    typeof events.$inferSelect,
    'bankName' | 'bankAccountName' | 'bankAccountNumber'
  >,
  nextBank: BankAccount | null | undefined,
): boolean {
  return (
    (existing.bankAccountNumber ?? null) !== (nextBank?.accountNumber ?? null) ||
    (existing.bankName ?? null) !== (nextBank?.bankName ?? null) ||
    (existing.bankAccountName ?? null) !== (nextBank?.accountName ?? null)
  );
}

export function buildEventBankChangedStatementsIfChanged(
  rawDb: D1Database,
  params: {
    existing: Pick<
      typeof events.$inferSelect,
      'status' | 'bankName' | 'bankAccountName' | 'bankAccountNumber'
    >;
    nextBank: BankAccount | null | undefined;
    actor: { id: string; email: string; name: string };
    unit: Unit;
    eventId: string;
    title: string;
    now: number;
    guardVersion?: number;
    requireEventExists?: boolean;
  },
): D1PreparedStatement[] {
  const {
    existing,
    nextBank,
    actor,
    unit,
    eventId,
    title,
    now,
    guardVersion,
    requireEventExists = false,
  } = params;

  if (existing.status === 'draft' || !hasEventBankChanged(existing, nextBank)) {
    return [];
  }

  const hasGuard = guardVersion !== undefined || requireEventExists;
  const whereGuardClause =
    guardVersion !== undefined
      ? 'WHERE EXISTS (SELECT 1 FROM events WHERE id = ? AND version = ? AND updated_at = ?)'
      : requireEventExists
        ? 'WHERE EXISTS (SELECT 1 FROM events WHERE id = ?)'
        : '';
  const andGuardClause =
    guardVersion !== undefined
      ? 'AND EXISTS (SELECT 1 FROM events WHERE id = ? AND version = ? AND updated_at = ?)'
      : requireEventExists
        ? 'AND EXISTS (SELECT 1 FROM events WHERE id = ?)'
        : '';
  const guardBinds: Array<string | number> =
    guardVersion !== undefined
      ? [eventId, guardVersion, now]
      : requireEventExists
        ? [eventId]
        : [];

  const expiresAt = now + EMAIL_DROP_AFTER_MS;
  const htmlBody = renderEmailHtml({
    title: 'Payment account updated',
    bodyParagraphs: [
      `The payment bank account for ${title} has changed.`,
      'Please check your registration link before making a transfer.',
    ],
  });
  const textBody = `The bank account for ${title} has changed. Check your registration link before transferring.`;
  const pushPayload = JSON.stringify({
    eventId,
    title: 'Payment account changed',
    body: `The bank account for ${title} was updated. Check your ticket before transferring.`,
    link: '/tickets',
  });

  return [
    rawDb
      .prepare(
        `INSERT INTO audit_log (id, actor_user_id, actor_label, action, target_type, target_id, details, created_at)
         SELECT ?, ?, ?, 'event_bank_updated', 'event', ?, ?, ?
         ${whereGuardClause}`,
      )
      .bind(
        randomId('aud'),
        actor.id,
        actor.email,
        eventId,
        clip(`Bank account updated on ${title}`, 1000),
        now,
        ...guardBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at)
         SELECT ?, 'mission_admins', 'all', 'bank_changed', 'Event bank account updated', ?, ?, ?
         ${whereGuardClause}`,
      )
      .bind(
        randomId('nt'),
        clip(`${actor.name} updated the bank account on "${title}" (${unit.name}).`, 500),
        clip(`/manage/events/${eventId}`, 300),
        now,
        ...guardBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO notifications (id, audience_type, audience_id, type, title, body, link, created_at)
         SELECT
           'nt_' || lower(hex(randomblob(8))),
           'person',
           user_id,
           'event_bank_changed',
           'Payment account changed',
           ?,
           '/tickets',
           ?
         FROM submissions
         WHERE event_id = ?
           AND status = 'pending_payment'
           AND user_id IS NOT NULL
           ${andGuardClause}`,
      )
      .bind(
        clip(`The bank account for ${title} was updated. Check your ticket before transferring.`, 500),
        now,
        eventId,
        ...guardBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO email_queue (
           id, dedupe_key, priority, to_email, subject, html_body, text_body,
           attempts, expires_at, created_at, updated_at
         )
         SELECT
           'em_' || lower(hex(randomblob(8))),
           'bank_chg:' || id || ':' || ?,
           'transactional',
           lower(trim(email)),
           ?, ?, ?, 0, ?, ?, ?
         FROM submissions
         WHERE event_id = ?
           AND status = 'pending_payment'
           AND email IS NOT NULL
           AND trim(email) != ''
           ${andGuardClause}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        String(now),
        `Bank account updated for ${title}`,
        htmlBody,
        textBody,
        expiresAt,
        now,
        now,
        eventId,
        ...guardBinds,
      ),
    rawDb
      .prepare(
        `INSERT INTO jobs (id, dedupe_key, type, payload_json, run_at, position, attempts, created_at, updated_at)
         SELECT ?, ?, 'event_bank_changed', ?, ?, 0, 0, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM submissions
           WHERE event_id = ? AND status = 'pending_payment'
         )
         ${hasGuard ? andGuardClause : ''}
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(
        randomId('job'),
        `bank_chg_push:${eventId}:${now}`,
        pushPayload,
        now,
        now,
        now,
        eventId,
        ...guardBinds,
      ),
  ];
}
```

---

#### 2. `src/worker/routes/manage/events/crud.ts`

1. Swap the import from `notifyEventBankChanged` to `buildEventBankChangedStatementsIfChanged`.
2. Delete the local `const bankChanged = ...` variable.
3. Spread the helper into `batchStmts` (right after `buildEventUpdateStatement` / `buildKeyRemapStatements`):

```ts
    ...buildEventBankChangedStatementsIfChanged(rawDb, {
      existing,
      nextBank: input.bank,
      actor: user,
      unit,
      eventId: id,
      title: input.title,
      now,
      guardVersion: nextVersion,
    }),
```

4. Delete the separate post-batch `if (bankChanged && existing.status === 'published') { await notifyEventBankChanged(...); }` block.

---

#### 3. `src/worker/routes/manage/events/series.ts`

1. Swap the import from `notifyEventBankChanged` to `buildEventBankChangedStatementsIfChanged`.
2. Delete the local `const bankChanged = ...` variable.
3. In **Branch 1 (`splitDate <= firstDateKey`, whole series)**, remove the post-batch `if (bankChanged ...)` call and spread the helper into `batchStmts`:

```ts
    ...buildEventBankChangedStatementsIfChanged(rawDb, {
      existing,
      nextBank: input.bank,
      actor: user,
      unit,
      eventId: id,
      title: input.title,
      now,
      guardVersion: nextVersion,
    }),
```

4. In **Branch 2 (`splitDate > firstDateKey`, this and following)**, spread the helper into `batchStmts` **after** the `UPDATE submissions` statement (so it alerts the `pending_payment` registrations that were just moved onto `newEventId`, without alerting unaffected earlier dates on `id`):

```ts
    ...buildEventBankChangedStatementsIfChanged(rawDb, {
      existing,
      nextBank: input.bank,
      actor: user,
      unit,
      eventId: newEventId,
      title: input.title,
      now,
      requireEventExists: true,
    }),
```

---

### Notes
- `PUT /events/:id/exceptions` does not accept bank fields, and `POST /events` only creates new events, so `crud.ts` `PUT` and both branches of `series.ts` `POST /split` cover every event bank write path.
- Checking `existing.status === 'draft'` inside the helper also catches bank edits made while an event is `hidden` (preventing silent edits before an admin unhides it).
- Because the statements run in the same `rawDb.batch(...)` with `guardVersion` / `requireEventExists`, stale-version conflicts never emit spurious fraud alerts, and `wakeSender(c.env.SENDER)` is already called in `waitUntil` on all three paths.