Yes — **H12 still exists** in both places:

1. **`src/worker/routes/manage/events/series.ts` (`POST /events/:id/split`)** copies future exceptions onto `newEventId` with `INSERT INTO exceptions ... SELECT ...` but never deletes the migrated exceptions from the old segment `id`.
2. **`src/shared/recurrence.ts` (`expand`)** appends moved exceptions (`exc.startAt !== null`) at the end of the function without checking `effectiveUntilDate` (`seriesEndDate` / `rule.untilDate`), so an old segment still emits moved exceptions whose original date is past its end date.

---

### Fix

#### 1. `src/worker/routes/manage/events/series.ts`
Immediately after the `INSERT INTO exceptions ... SELECT ...` statement in `batchStmts` (inside the `splitDate > firstDateKey` branch), delete the exact exceptions that were migrated from the old segment:

```ts
    rawDb
      .prepare(
        `DELETE FROM exceptions
         WHERE event_id = ?
           AND substr(occurrence_key, 1, 10) >= ?
           AND substr(occurrence_key, 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
           AND json_extract(?, '$."' || substr(occurrence_key, 1, 10) || '"') IS NOT NULL
           AND EXISTS (SELECT 1 FROM events WHERE id = ?)`,
      )
      .bind(id, splitDate, dateMapJson, newEventId),
```

Because `rawDb.batch(...)` runs sequentially in one transaction, step 4 copies the matching rows to `newEventId` and step 5 removes those same rows from `id`. Keeping the `json_extract(...) IS NOT NULL` guard avoids deleting any unmapped exception tied to an old cancelled submission, while still preventing it from emitting via the expander fix below.

---

#### 2. `src/shared/recurrence.ts`
In the moved-exception loop at the end of `expand`, check the exception key's original date against `effectiveUntilDate` before emitting:

```ts
  // Include any exception moved INTO this window from outside the search window
  for (const exc of exceptions) {
    if (emittedKeys.has(exc.occurrenceKey)) continue;
    if (exc.startAt === null) continue;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(exc.occurrenceKey);
    if (match) {
      const origDateKey = `${match[1]}-${match[2]}-${match[3]}`;
      if (effectiveUntilDate && origDateKey > effectiveUntilDate) continue;
    }
    const excEnd = exc.endAt ?? exc.startAt + durationMs;
    if (!overlapsWindow(exc.startAt, excEnd, fromMs, clampedToMs)) continue;
    const origStartMs = match
      ? lagosLocalToUtcMs(
          Number(match[1]),
          Number(match[2]),
          Number(match[3]),
          Number(match[4]),
          Number(match[5]),
        )
      : exc.startAt;
    results.push(makeOccurrence(series, exc.occurrenceKey, origStartMs, origStartMs + durationMs, exc));
  }
```

### Notes
- Comparing **`origDateKey`** (not `exc.startAt`) is intentional: an occurrence originally scheduled *before* `seriesEndDate` and moved *after* it stays on the old segment (it wasn't split into the new one) and still renders once.
- Checking `effectiveUntilDate` covers both `seriesEndDate` (split series) and `rule.untilDate` (shortened series).