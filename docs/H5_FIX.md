Yes — **H5 still exists** in both files:

1. **`src/worker/routes/manage/registrations/actions.ts`** computes `newHold = Math.min(ev.startAt, now + holdMs)` and reuses it for `reject`, `undo`, and `reinstate`. On a recurring series whose first date (`ev.startAt`) is in the past, the registration immediately gets an expired hold.
2. **`src/worker/routes/admin/operations.ts`** computes `newHold = Math.min(ev.startAt, now + (ev.regHoldHours || DEFAULT_HOLD_HOURS) * 3600000)` on unhide and applies it to every `pending_payment` submission for the event, rather than using each submission's occurrence start.

(`src/worker/routes/registration.ts` already uses `occStart`, so new registrations are unaffected.)

The codebase already has `resolveOccurrenceSnapshot` in `src/worker/services/events.ts`, which resolves both a recurring series `occurrenceKey` (`Africa/Lagos`) and any single-date `exceptions` override.

---

### Fix

#### 1. `src/worker/routes/manage/registrations/actions.ts`

Update imports:

```ts
import { attendees, exceptions, submissions, type events } from '../../../db/schema';
import { resolveOccurrenceSnapshot } from '../../../services/events';
```

In `applySubmissionAction`, replace:

```ts
  const holdMs = (ev.regHoldHours ?? DEFAULT_HOLD_HOURS) * 60 * 60 * 1000;
  const newHold = Math.min(ev.startAt, now + holdMs);
```

with (only querying `exceptions` on the actions that actually compute a hold, and never referencing `ev.startAt`):

```ts
  let newHold: number | null = null;
  if (
    ev.regHoldHours &&
    (action === 'reject' || action === 'undo' || action === 'reinstate')
  ) {
    const exc = await db
      .select()
      .from(exceptions)
      .where(and(eq(exceptions.eventId, ev.id), eq(exceptions.occurrenceKey, sub.occurrenceKey)))
      .get();
    const resolved = resolveOccurrenceSnapshot(ev, exc, sub.occurrenceKey);
    newHold = Math.min(resolved.startAt, now + ev.regHoldHours * 60 * 60 * 1000);
  }
```

And you can also remove the now-unused `DEFAULT_HOLD_HOURS` import from `actions.ts`, and simplify the three bind expressions to `newHold` / `prev === 'pending_payment' ? newHold : null` / `newHold`.

---

#### 2. `src/worker/routes/admin/operations.ts`

Update imports:

```ts
import { and, desc, eq, sql } from 'drizzle-orm';
```

```ts
import {
  assignments,
  auditLog,
  events,
  exceptions,
  jobs,
  submissions,
  usageCounters,
  user as userTable,
} from '../../db/schema';
```

```ts
import { resolveOccurrenceSnapshot } from '../../services/events';
```

In `POST /events/:id/hide`, replace the unhide hold renewal block:

```ts
    if (restoredStatus === 'published' && ev.regHoldHours) {
      const newHold = Math.min(ev.startAt, now + (ev.regHoldHours || DEFAULT_HOLD_HOURS) * 3600000);
      await db
        .update(submissions)
        .set({ holdExpiresAt: newHold, updatedAt: now })
        .where(sql`${submissions.eventId} = ${id} AND ${submissions.status} = 'pending_payment'`);
    }
```

with a single bulk `UPDATE` that calculates each occurrence's fresh hold using `resolveOccurrenceSnapshot`:

```ts
    if (restoredStatus === 'published' && ev.regHoldHours) {
      const pendingSubs = await db
        .select({ occurrenceKey: submissions.occurrenceKey })
        .from(submissions)
        .where(and(eq(submissions.eventId, id), eq(submissions.status, 'pending_payment')));

      if (pendingSubs.length > 0) {
        const excRows = await db
          .select()
          .from(exceptions)
          .where(eq(exceptions.eventId, id));
        const excMap = new Map(excRows.map((ex) => [ex.occurrenceKey, ex]));
        const holdDeadline = now + (ev.regHoldHours || DEFAULT_HOLD_HOURS) * 3600000;

        const holdByOcc = new Map<string, number>();
        for (const s of pendingSubs) {
          if (!holdByOcc.has(s.occurrenceKey)) {
            const occStart = resolveOccurrenceSnapshot(
              ev,
              excMap.get(s.occurrenceKey),
              s.occurrenceKey,
            ).startAt;
            holdByOcc.set(s.occurrenceKey, Math.min(occStart, holdDeadline));
          }
        }

        const holdMapJson = JSON.stringify(Object.fromEntries(holdByOcc));
        await c.env.DB.prepare(
          `UPDATE submissions
           SET hold_expires_at = CAST(json_extract(?, '$."' || occurrence_key || '"') AS INTEGER),
               updated_at = ?
           WHERE event_id = ?
             AND status = 'pending_payment'
             AND json_extract(?, '$."' || occurrence_key || '"') IS NOT NULL`,
        )
          .bind(holdMapJson, now, id, holdMapJson)
          .run();
      }
    }
```

---

### Notes
- Using `resolveOccurrenceSnapshot` ensures holds are capped at each registration's actual occurrence start (including rescheduled single-date exceptions on a recurring series), never `ev.startAt`.
- Computing the `holdByOcc` map via a `Map` and updating all `pending_payment` rows in one `json_extract` query keeps unhide to constant D1 queries regardless of how many submissions or occurrences exist.