Yes — **H3 still exists** in the current codebase:

1. **`src/worker/routes/manage/events/series.ts` (`POST /events/:id/split`)** only rejects `existing.status === 'cancelled'`. A `draft` or `hidden` series can be split, and the second-branch `INSERT` always sets `'published'` (and the `UPDATE` / `INSERT` SQL clauses don't guard `status = 'published'`).
2. **`src/worker/routes/admin/operations.ts` (`POST /events/:id/hide`)** does not save the status before hiding, always sets `status: 'published'` on unhide, and unconditionally renews unpaid payment holds even if the event was previously `draft` or `cancelled`.
3. **`src/worker/routes/manage/events/crud.ts` (`POST /events/:id/cancel`)** does not clear any stored `pre_hide_status` when cancelling.
4. **`src/app/screens/manage/EventEditorScreen.tsx` / `EventActionDialogs.tsx`** always show the Hide/Unhide action and assume unhiding always restores visibility and renews payment holds.

---

### Changes to fix H3

#### 1. `src/worker/db/schema/events.ts`
Add a nullable `pre_hide_status` column to `events`:

```ts
    status: text('status').notNull().default('draft'),
    preHideStatus: text('pre_hide_status'),
    hiddenReason: text('hidden_reason'),
    cancelledReason: text('cancelled_reason'),
```

> **Note:** After making this schema edit, generate and apply a D1 migration (`npm run db:generate`, then `npm run db:migrate:local` / `npm run db:migrate:remote`). The generated SQL adds:
> ```sql
> ALTER TABLE `events` ADD `pre_hide_status` text;
> ```

---

#### 2. `src/shared/types.ts`
Expose `preHideStatus` on `ManagedEvent` (keeping `PublicEvent` and the public catalogue unchanged):

```ts
export interface ManagedEvent extends PublicEvent {
  preHideStatus: EventStatus | null;
  bank: BankAccount | null;
  notifyMembers: boolean;
  notifiedAt: number | null;
  createdAt: number;
}
```

---

#### 3. `src/worker/services/events.ts`
Import `EventStatus`, add a strict type-safe parser, and populate `preHideStatus` in `mapManagedEvent`:

```ts
import type {
  AvailabilityInfo,
  EventException,
  EventStatus,
  ManagedEvent,
  PublicEvent,
  RecurrenceRule,
  ReminderOffset,
} from '../../shared/types';
```

```ts
function parseEventStatus(raw: string | null): EventStatus | null {
  if (raw === 'draft' || raw === 'published' || raw === 'cancelled' || raw === 'hidden') {
    return raw;
  }
  return null;
}
```

```ts
export function mapManagedEvent(
  ev: EventRow,
  fam: FamilyRow,
  excRows: ReadonlyArray<ExceptionRow>,
): ManagedEvent {
  const pub = mapPublicEvent(ev, fam, excRows);
  return {
    ...pub,
    preHideStatus: parseEventStatus(ev.preHideStatus),
    bank:
      ev.bankName && ev.bankAccountName && ev.bankAccountNumber
        ? {
            bankName: ev.bankName,
            accountName: ev.bankAccountName,
            accountNumber: ev.bankAccountNumber,
          }
        : null,
    notifyMembers: ev.notifyMembers,
    notifiedAt: ev.notifiedAt,
    createdAt: ev.createdAt,
  };
}
```

---

#### 4. `src/worker/routes/manage/events/helpers.ts`
Allow `buildEventUpdateStatement` to guard against concurrent status changes via an optional `expectedStatus`:

```ts
export function buildEventUpdateStatement(
  rawDb: D1Database,
  params: {
    id: string;
    expectedVersion: number;
    expectedStatus?: string;
    input: EventWriteInput;
    contactPhone: string;
    feeKobo: number;
    timezone: string;
    status: string;
    notifiedAt: number | null;
    now: number;
  },
): D1PreparedStatement {
  const {
    id,
    expectedVersion,
    expectedStatus,
    input,
    contactPhone,
    feeKobo,
    timezone,
    status,
    notifiedAt,
    now,
  } = params;
  const whereStatusClause = expectedStatus ? ' AND status = ?' : '';
  const whereStatusBinds = expectedStatus ? [expectedStatus] : [];
  return rawDb
    .prepare(
      `UPDATE events
       SET title = ?,
           category_id = ?,
           description = ?,
           start_at = ?,
           end_at = ?,
           all_day = ?,
           timezone = ?,
           online_only = ?,
           venue = ?,
           street = ?,
           town = ?,
           state = ?,
           online_link = ?,
           contact_name = ?,
           contact_phone = ?,
           flyer_key = ?,
           recurrence_json = ?,
           reminders_json = ?,
           status = ?,
           notify_members = ?,
           notified_at = ?,
           reg_enabled = ?,
           reg_eligibility = ?,
           reg_capacity = ?,
           reg_opens_at = ?,
           reg_closes_at = ?,
           reg_series_opens_days = ?,
           reg_fee_kobo = ?,
           reg_hold_hours = ?,
           reg_group_enabled = ?,
           reg_group_max_size = ?,
           bank_name = ?,
           bank_account_name = ?,
           bank_account_number = ?,
           version = version + 1,
           updated_at = ?
       WHERE id = ? AND version = ?${whereStatusClause}`,
    )
    .bind(
      input.title,
      input.categoryId,
      input.description,
      input.startAt,
      input.endAt,
      input.allDay ? 1 : 0,
      timezone,
      input.onlineOnly ? 1 : 0,
      input.onlineOnly ? '' : input.venue,
      input.onlineOnly ? '' : input.street,
      input.onlineOnly ? '' : input.town,
      input.state,
      input.onlineLink,
      input.contactName,
      contactPhone,
      input.flyerKey,
      input.recurrence ? JSON.stringify(input.recurrence) : null,
      JSON.stringify(input.reminders),
      status,
      input.notifyMembers ? 1 : 0,
      notifiedAt,
      input.registration.enabled ? 1 : 0,
      input.registration.eligibility,
      input.registration.capacity,
      input.registration.opensAt,
      input.registration.closesAt,
      input.registration.seriesOpensDaysBefore,
      feeKobo,
      feeKobo > 0 ? input.registration.holdHours : null,
      input.registration.groupEnabled ? 1 : 0,
      input.registration.groupMaxSize,
      input.bank?.bankName ?? null,
      input.bank?.accountName ?? null,
      input.bank?.accountNumber ?? null,
      now,
      id,
      expectedVersion,
      ...whereStatusBinds,
    );
}
```

---

#### 5. `src/worker/routes/manage/events/series.ts`
Require `existing.status === 'published'` before splitting, and enforce `status = 'published'` atomically inside both the whole-series edit branch and the split-series branch:

1. Replace the `cancelled` check at the top of `POST /events/:id/split`:
```ts
  if (existing.status !== 'published') {
    return jsonError(c, 409, 'CONFLICT', 'Only published series can be split.');
  }
```

2. In the `splitDate <= firstDateKey` branch, pass `expectedStatus: 'published'` to `buildEventUpdateStatement`:
```ts
      buildEventUpdateStatement(rawDb, {
        id,
        expectedVersion: existing.version,
        expectedStatus: 'published',
        input,
        contactPhone,
        feeKobo,
        timezone: 'Africa/Lagos',
        status: 'published',
        notifiedAt: existing.notifiedAt,
        now,
      }),
```

3. In the `splitDate > firstDateKey` branch, add `AND status = 'published'` to both the truncate `UPDATE` and the new-segment `INSERT ... WHERE EXISTS`:
```sql
      .prepare(
        `UPDATE events
         SET series_end_date = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND version = ? AND status = 'published'`,
      )
```
and
```sql
         WHERE EXISTS (
           SELECT 1 FROM events
           WHERE id = ? AND version = ? AND updated_at = ? AND series_end_date = ? AND status = 'published'
         )
```

---

#### 6. `src/worker/routes/manage/events/crud.ts`
In `POST /events/:id/cancel`, clear `pre_hide_status` when cancelling:

```ts
    c.env.DB.prepare(
      `UPDATE events
       SET status = 'cancelled', cancelled_reason = ?, pre_hide_status = NULL, version = version + 1, updated_at = ?
       WHERE id = ?`,
    ).bind(reason, now, id),
```

---

#### 7. `src/worker/routes/admin/operations.ts`
Atomically save `pre_hide_status = status` when hiding, restore `pre_hide_status` (fail-safe to `'cancelled'` if `cancelledReason` is set, otherwise `'draft'`, for any pre-migration hidden rows with `NULL`) when unhiding, guard against double-hide / unhide-when-not-hidden, and only renew unpaid payment holds when restoring to `'published'`:

```ts
operationAdminRoutes.post('/events/:id/hide', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as { hidden?: boolean; reason?: string };

  const ev = await db.select().from(events).where(eq(events.id, id)).get();
  if (!ev) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const now = Date.now();
  const hide = body.hidden !== false;
  const reason = (body.reason ?? '').trim().slice(0, 300);

  let restoredStatus: 'draft' | 'published' | 'cancelled' = 'draft';

  if (hide) {
    if (!reason) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide a reason for hiding this event.');
    }
    if (ev.status === 'hidden') {
      return jsonError(c, 409, 'CONFLICT', 'This event is already hidden.');
    }

    const res = await c.env.DB.prepare(
      `UPDATE events
       SET pre_hide_status = status,
           status = 'hidden',
           hidden_reason = ?,
           version = version + 1,
           updated_at = ?
       WHERE id = ? AND status != 'hidden'`,
    )
      .bind(reason, now, id)
      .run();
    if (!res.meta.changes) {
      return jsonError(c, 409, 'CONFLICT', 'This event is already hidden.');
    }
  } else {
    if (ev.status !== 'hidden') {
      return jsonError(c, 409, 'CONFLICT', 'This event is not hidden.');
    }

    restoredStatus =
      ev.preHideStatus === 'draft' ||
      ev.preHideStatus === 'published' ||
      ev.preHideStatus === 'cancelled'
        ? ev.preHideStatus
        : ev.cancelledReason
          ? 'cancelled'
          : 'draft';

    const res = await c.env.DB.prepare(
      `UPDATE events
       SET status = ?,
           pre_hide_status = NULL,
           hidden_reason = NULL,
           version = version + 1,
           updated_at = ?
       WHERE id = ? AND status = 'hidden' AND version = ?`,
    )
      .bind(restoredStatus, now, id, ev.version)
      .run();
    if (!res.meta.changes) {
      return jsonError(
        c,
        409,
        'CONFLICT',
        'This event was changed by someone else. Reload and try again.',
      );
    }

    if (restoredStatus === 'published' && ev.regHoldHours) {
      const newHold = Math.min(ev.startAt, now + (ev.regHoldHours || DEFAULT_HOLD_HOURS) * 3600000);
      await db
        .update(submissions)
        .set({ holdExpiresAt: newHold, updatedAt: now })
        .where(sql`${submissions.eventId} = ${id} AND ${submissions.status} = 'pending_payment'`);
    }
  }

  const restoreNotice =
    restoredStatus === 'published'
      ? ev.regHoldHours
        ? 'This event is visible again. Unpaid registrations received a fresh payment hold.'
        : 'This event is visible again.'
      : `This event was restored to ${restoredStatus} status.`;

  await createNotification(db, {
    audienceType: 'unit_leaders',
    audienceId: ev.unitId,
    type: hide ? 'event_hidden' : 'event_unhidden',
    title: hide ? `Event hidden: ${ev.title}` : `Event restored: ${ev.title}`,
    body: hide ? reason : restoreNotice,
    link: `/manage/events/${ev.id}`,
  });

  // Email unit leaders when an event is hidden or unhidden (Spec §12)
  const leaderEmails = await db
    .select({ email: userTable.email })
    .from(assignments)
    .innerJoin(userTable, eq(assignments.userId, userTable.id))
    .where(eq(assignments.unitId, ev.unitId));
  for (const leader of leaderEmails) {
    const subject = hide ? `Event hidden: ${ev.title}` : `Event restored: ${ev.title}`;
    const msg = hide
      ? `Your event "${ev.title}" was hidden by a Mission admin. Reason: ${reason}`
      : `Your event "${ev.title}" was restored by a Mission admin. ${restoreNotice}`;
    await enqueueEmail(db, {
      dedupeKey: `ev_vis:${ev.id}:${hide ? 'hide' : 'unhide'}:${leader.email}:${now}`,
      priority: 'transactional',
      toEmail: leader.email,
      subject,
      htmlBody: renderEmailHtml({
        title: subject,
        bodyParagraphs: [msg],
        ctaLabel: 'Open Manage',
        ctaUrl: `${c.get('origin')}/manage/events/${ev.id}`,
      }),
      textBody: msg,
    });
  }

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: hide ? 'event_hidden' : 'event_unhidden',
    targetType: 'event',
    targetId: id,
    details: hide
      ? `From ${ev.status}: ${reason}`
      : `Restored to ${restoredStatus} by Mission admin`,
  });

  c.executionCtx.waitUntil(
    (async () => {
      await refreshCatalogue(c.env.CATALOGUE);
      await wakeSender(c.env.SENDER);
    })(),
  );
  return c.json({ ok: true, status: hide ? 'hidden' : restoredStatus });
});
```

---

#### 8. `src/app/screens/manage/event-editor/useEventEditor.ts`
Track `preHideStatus` from the loaded event and pass it through `dialogs`:

```ts
  const [status, setStatus] = useState<ManagedEvent['status']>('draft');
  const [preHideStatus, setPreHideStatus] = useState<ManagedEvent['preHideStatus']>(null);
```

When loading the event:
```ts
          setStatus(ev.status);
          setPreHideStatus(ev.preHideStatus);
```

In the returned object:
```ts
    dialogs: {
      preHideStatus,
      deleteOpen,
      ...
    },
```

---

#### 9. `src/app/screens/manage/event-editor/EventActionDialogs.tsx`
Accept `preHideStatus` and show the actual status that unhiding will restore:

Add to `Props`:
```ts
  preHideStatus: ManagedEvent['preHideStatus'];
```

Update the destructuring and the unhide `ConfirmDialog` message:
```ts
  const unhideMessage =
    preHideStatus === 'published'
      ? 'Restoring makes this event visible again and gives unpaid registrations a fresh full payment hold.'
      : preHideStatus === 'draft'
        ? 'This event will be restored as a draft.'
        : preHideStatus === 'cancelled'
          ? 'This event will be restored as cancelled.'
          : 'This event will be restored to its previous status.';
```

```tsx
      <ConfirmDialog
        open={hideOpen}
        title={status === 'hidden' ? 'Unhide event?' : 'Hide event?'}
        message={
          status === 'hidden'
            ? unhideMessage
            : 'Hiding closes registration and pauses reminders and payment holds.'
        }
        confirmLabel={status === 'hidden' ? 'Unhide event' : 'Hide event'}
        danger={status !== 'hidden'}
        onCancel={() => setHideOpen(false)}
        onConfirm={() => void handleToggleHide()}
      >
```

---

### Summary
- **Backend split bypass closed:** `POST /events/:id/split` now rejects any non-`published` series and re-checks `status = 'published'` atomically in SQL for both whole-series updates and series splits.
- **Hide/unhide republish bug closed:** Hiding atomically saves `pre_hide_status = status` (rejecting already-hidden events); unhiding restores `pre_hide_status` (failing safe to `'cancelled'`/`'draft'` for legacy rows), clears `pre_hide_status`, and only renews payment holds when restoring to `'published'`.
- **Cancel cleanup:** Cancelling clears `pre_hide_status` so stale state never remains.
- **UI clarity:** The unhide dialog explicitly states the exact status the event will return to. Note that admins can still hide any event (including cancelled ones, which appear in the public catalogue), matching Spec D9 without risking accidental publication on unhide.

Because this adds `pre_hide_status` to `events`, remember to run `npm run db:generate` and apply the migration to local and remote D1 before deploying.