import { useMemo, useState } from 'preact/hooks';
import { NIGERIAN_STATES } from '@shared/constants';
import { buildUnitMap } from '@shared/permissions';
import {
  EMPTY_DISCOVER_FILTERS,
  searchCatalogue,
  type DatePreset,
  type DiscoverFilters,
} from '@shared/search';
import type { EventOccurrence, PublicEvent } from '@shared/types';
import { useApp } from '../context';
import { fetchPastEvents } from '../lib/catalogue';
import { Button } from '../components/Button';
import { EventRow } from '../components/EventRow';
import { Checkbox, Field, SelectInput, TextInput } from '../components/Field';
import { AppHeader } from '../components/Nav';
import { Sheet } from '../components/Sheet';
import { EmptyState, ErrorState, ListSkeleton } from '../components/States';
import styles from './DiscoverScreen.module.css';

type FilterSheetType = 'date' | 'category' | 'state' | 'town' | 'area' | 'organiser' | null;

const DATE_LABELS: Record<DatePreset, string> = {
  any: 'Any date',
  today: 'Today',
  week: 'This week',
  month: 'This month',
  next_3_months: 'Next 3 months',
  custom: 'Custom range',
};

function chipLabel(base: string, items: string[], resolveName?: (v: string) => string): string {
  if (items.length === 0) return base;
  if (items.length === 1) {
    const val = items[0]!;
    return resolveName ? resolveName(val) : val;
  }
  return `${base} (${items.length})`;
}

export function DiscoverScreen() {
  const { catalogue, units, categories, catalogueLoading, catalogueError, refreshCatalogue } = useApp();
  const [filters, setFilters] = useState<DiscoverFilters>(EMPTY_DISCOVER_FILTERS);
  const [sheet, setSheet] = useState<FilterSheetType>(null);
  const [olderPast, setOlderPast] = useState<PublicEvent[]>([]);
  const [pastCursor, setPastCursor] = useState<number | null>(null);
  const [pastCursorId, setPastCursorId] = useState<string | null>(null);
  const [pastHasMore, setPastHasMore] = useState(true);
  const [loadingPast, setLoadingPast] = useState(false);
  const [pastError, setPastError] = useState<string | null>(null);

  const categoriesById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );
  const unitsById = useMemo(() => buildUnitMap(units), [units]);

  const allEvents = useMemo(() => {
    const base = catalogue?.events ?? [];
    if (!filters.includePast || olderPast.length === 0) return base;
    const seen = new Set(base.map((e) => e.id));
    return [...base, ...olderPast.filter((e) => !seen.has(e.id))];
  }, [catalogue, filters.includePast, olderPast]);

  const { results, upcomingResults, pastResults } = useMemo((): {
    results: EventOccurrence[];
    upcomingResults: EventOccurrence[];
    pastResults: EventOccurrence[];
  } => {
    const nowMs = Date.now();
    const list = searchCatalogue(allEvents, units, filters, nowMs);
    if (!filters.includePast) {
      return { results: list, upcomingResults: list, pastResults: [] };
    }
    const upcoming = list.filter((occ) => occ.endAt >= nowMs);
    const past = list.filter((occ) => occ.endAt < nowMs).sort((a, b) => b.startAt - a.startAt);
    return { results: list, upcomingResults: upcoming, pastResults: past };
  }, [allEvents, units, filters]);

  const hasActiveFilters =
    filters.query.trim().length >= 2 ||
    filters.datePreset !== 'any' ||
    filters.states.length > 0 ||
    filters.towns.length > 0 ||
    filters.areaUnitIds.length > 0 ||
    filters.organiserUnitIds.length > 0 ||
    filters.categoryIds.length > 0 ||
    filters.includePast;

  const toggleArr = (arr: string[], val: string, checked: boolean): string[] =>
    checked ? Array.from(new Set([...arr, val])) : arr.filter((x) => x !== val);

  const loadOlderPast = async () => {
    setLoadingPast(true);
    setPastError(null);
    try {
      const initialBefore = Date.now() - (catalogue?.pastWindowDays ?? 90) * 86400000;
      const res = await fetchPastEvents(pastCursor ?? initialBefore, pastCursorId ?? undefined);
      setOlderPast((prev) => [...prev, ...res.events]);
      setPastCursor(res.nextBefore);
      setPastCursorId(res.nextBeforeId);
      setPastHasMore(res.hasMore);
    } catch (err) {
      setPastError(err instanceof Error ? err.message : 'Could not load older past events.');
    } finally {
      setLoadingPast(false);
    }
  };

  const areas = useMemo(
    () => units.filter((u) => u.level === 'zone' || u.level === 'district'),
    [units],
  );

  const availableTowns = useMemo(() => {
    const map = new Map<string, string>();
    for (const ev of allEvents) {
      const t = ev.town.trim();
      if (t) {
        const key = t.toLowerCase();
        if (!map.has(key)) map.set(key, t);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [allEvents]);

  const customRangeError = useMemo(() => {
    if (filters.datePreset !== 'custom' || !filters.customFrom || !filters.customTo) return '';
    if (filters.customFrom > filters.customTo) return 'End date must be on or after start date.';
    const diffDays =
      (Date.parse(`${filters.customTo}T00:00:00Z`) - Date.parse(`${filters.customFrom}T00:00:00Z`)) /
      86400000;
    if (diffDays > 186) return 'Custom range is limited to 186 days.';
    return '';
  }, [filters.datePreset, filters.customFrom, filters.customTo]);

  return (
    <div>
      <AppHeader title="Discover" headingLevel="h1" />

      <div class={styles.controls}>
        <Field id="discover-search" label="Search all programmes">
          <TextInput
            id="discover-search"
            type="search"
            placeholder="Title, venue or town..."
            maxLength={40}
            value={filters.query}
            onInput={(e) =>
              setFilters((f) => ({ ...f, query: (e.currentTarget as HTMLInputElement).value }))
            }
          />
        </Field>

        <div class={styles.chips}>
          <button
            type="button"
            class={`${styles.chip} ${filters.datePreset !== 'any' ? styles.chipActive : ''}`}
            onClick={() => setSheet('date')}
          >
            {DATE_LABELS[filters.datePreset]}
          </button>
          <button
            type="button"
            class={`${styles.chip} ${filters.categoryIds.length > 0 ? styles.chipActive : ''}`}
            onClick={() => setSheet('category')}
          >
            {chipLabel('Category', filters.categoryIds, (id) => categoriesById.get(id)?.name ?? id)}
          </button>
          <button
            type="button"
            class={`${styles.chip} ${filters.states.length > 0 ? styles.chipActive : ''}`}
            onClick={() => setSheet('state')}
          >
            {chipLabel('State', filters.states)}
          </button>
          <button
            type="button"
            class={`${styles.chip} ${filters.towns.length > 0 ? styles.chipActive : ''}`}
            onClick={() => setSheet('town')}
          >
            {chipLabel('Town', filters.towns)}
          </button>
          <button
            type="button"
            class={`${styles.chip} ${filters.areaUnitIds.length > 0 ? styles.chipActive : ''}`}
            onClick={() => setSheet('area')}
          >
            {chipLabel('Zone/District', filters.areaUnitIds, (id) => unitsById.get(id)?.name ?? id)}
          </button>
          <button
            type="button"
            class={`${styles.chip} ${filters.organiserUnitIds.length > 0 ? styles.chipActive : ''}`}
            onClick={() => setSheet('organiser')}
          >
            {chipLabel('Organiser', filters.organiserUnitIds, (id) => unitsById.get(id)?.name ?? id)}
          </button>
          <button
            type="button"
            class={`${styles.chip} ${filters.includePast ? styles.chipActive : ''}`}
            aria-pressed={filters.includePast}
            onClick={() => setFilters((f) => ({ ...f, includePast: !f.includePast }))}
          >
            Include past
          </button>
        </div>
      </div>

      <div class={styles.countBar} role="status" aria-live="polite">
        <span>
          {results.length} {results.length === 1 ? 'programme' : 'programmes'}
        </span>
        {hasActiveFilters && (
          <Button
            variant="quiet"
            compact
            onClick={() => setFilters(EMPTY_DISCOVER_FILTERS)}
          >
            Clear filters
          </Button>
        )}
      </div>

      {catalogueLoading && !catalogue ? (
        <div class="container-reading">
          <ListSkeleton count={5} />
        </div>
      ) : catalogueError && !catalogue ? (
        <div class="container-reading">
          <ErrorState message={catalogueError} onRetry={() => void refreshCatalogue(true)} />
        </div>
      ) : results.length === 0 ? (
        <EmptyState
          icon="search"
          message="No programmes match your search."
          actionLabel={hasActiveFilters ? 'Clear filters' : undefined}
          onAction={hasActiveFilters ? () => setFilters(EMPTY_DISCOVER_FILTERS) : undefined}
        />
      ) : filters.includePast ? (
        <div>
          {upcomingResults.length > 0 && (
            <section>
              <h2 class={styles.sectionHeading}>
                Upcoming ({upcomingResults.length})
              </h2>
              {upcomingResults.map((occ) => (
                <EventRow
                  key={`${occ.eventId}:${occ.occurrenceKey}`}
                  occurrence={occ}
                  category={categoriesById.get(occ.categoryId)}
                  unit={unitsById.get(occ.unitId)}
                  showDate
                />
              ))}
            </section>
          )}
          {pastResults.length > 0 && (
            <section>
              <h2 class={styles.sectionHeading}>
                Past ({pastResults.length})
              </h2>
              {pastResults.map((occ) => (
                <EventRow
                  key={`${occ.eventId}:${occ.occurrenceKey}`}
                  occurrence={occ}
                  category={categoriesById.get(occ.categoryId)}
                  unit={unitsById.get(occ.unitId)}
                  showDate
                />
              ))}
            </section>
          )}
        </div>
      ) : (
        <div>
          {results.map((occ) => (
            <EventRow
              key={`${occ.eventId}:${occ.occurrenceKey}`}
              occurrence={occ}
              category={categoriesById.get(occ.categoryId)}
              unit={unitsById.get(occ.unitId)}
              showDate
            />
          ))}
        </div>
      )}

      {filters.includePast && pastError && (
        <div class="container-reading">
          <ErrorState message={pastError} onRetry={() => void loadOlderPast()} />
        </div>
      )}

      {filters.includePast && pastHasMore && (
        <div class={styles.loadMore}>
          <Button
            variant="secondary"
            loading={loadingPast}
            loadingText="Loading..."
            onClick={() => void loadOlderPast()}
          >
            Load older past events
          </Button>
        </div>
      )}

      <Sheet
        open={sheet !== null}
        title={
          sheet === 'date'
            ? 'Date'
            : sheet === 'category'
              ? 'Categories'
              : sheet === 'state'
                ? 'States'
                : sheet === 'town'
                  ? 'Towns'
                  : sheet === 'area'
                    ? 'Zones and districts'
                    : 'Organiser'
        }
        onClose={() => setSheet(null)}
        footer={
          <Button variant="primary" fullWidth onClick={() => setSheet(null)}>
            Show results ({results.length})
          </Button>
        }
      >
        {sheet === 'date' && (
          <div class="stack-3">
            <Field id="date-preset" label="When">
              <SelectInput
                id="date-preset"
                value={filters.datePreset}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    datePreset: (e.currentTarget as HTMLSelectElement).value as DatePreset,
                  }))
                }
              >
                {(Object.keys(DATE_LABELS) as DatePreset[]).map((k) => (
                  <option key={k} value={k}>
                    {DATE_LABELS[k]}
                  </option>
                ))}
              </SelectInput>
            </Field>
            {filters.datePreset === 'custom' && (
              <div class="stack-3">
                <Field id="date-from" label="From">
                  <TextInput
                    id="date-from"
                    type="date"
                    value={filters.customFrom}
                    onChange={(e) =>
                      setFilters((f) => ({
                        ...f,
                        customFrom: (e.currentTarget as HTMLInputElement).value,
                      }))
                    }
                  />
                </Field>
                <Field id="date-to" label="To (max 186 days)" error={customRangeError || undefined}>
                  <TextInput
                    id="date-to"
                    type="date"
                    invalid={Boolean(customRangeError)}
                    value={filters.customTo}
                    onChange={(e) =>
                      setFilters((f) => ({
                        ...f,
                        customTo: (e.currentTarget as HTMLInputElement).value,
                      }))
                    }
                  />
                </Field>
              </div>
            )}
          </div>
        )}

        {sheet === 'town' && (
          <div class="stack-2">
            {availableTowns.length === 0 ? (
              <p class="muted">No towns listed in the current catalogue yet.</p>
            ) : (
              availableTowns.map((town) => (
                <Checkbox
                  key={town}
                  id={`town-${town}`}
                  checked={filters.towns.includes(town)}
                  onChange={(c) =>
                    setFilters((f) => ({ ...f, towns: toggleArr(f.towns, town, c) }))
                  }
                  label={town}
                />
              ))
            )}
          </div>
        )}

        {sheet === 'category' && (
          <div class="stack-2">
            {categories.map((cat) => (
              <Checkbox
                key={cat.id}
                id={`cat-${cat.id}`}
                checked={filters.categoryIds.includes(cat.id)}
                onChange={(c) =>
                  setFilters((f) => ({ ...f, categoryIds: toggleArr(f.categoryIds, cat.id, c) }))
                }
                label={cat.name}
              />
            ))}
          </div>
        )}

        {sheet === 'state' && (
          <div class="stack-2">
            {NIGERIAN_STATES.map((st) => (
              <Checkbox
                key={st}
                id={`st-${st}`}
                checked={filters.states.includes(st)}
                onChange={(c) =>
                  setFilters((f) => ({ ...f, states: toggleArr(f.states, st, c) }))
                }
                label={st}
              />
            ))}
          </div>
        )}

        {sheet === 'area' && (
          <div class="stack-2">
            {areas.map((u) => (
              <Checkbox
                key={u.id}
                id={`area-${u.id}`}
                checked={filters.areaUnitIds.includes(u.id)}
                onChange={(c) =>
                  setFilters((f) => ({ ...f, areaUnitIds: toggleArr(f.areaUnitIds, u.id, c) }))
                }
                label={`${u.name} (${u.level})`}
              />
            ))}
          </div>
        )}

        {sheet === 'organiser' && (
          <div class="stack-2">
            {units.map((u) => (
              <Checkbox
                key={u.id}
                id={`org-${u.id}`}
                checked={filters.organiserUnitIds.includes(u.id)}
                onChange={(c) =>
                  setFilters((f) => ({
                    ...f,
                    organiserUnitIds: toggleArr(f.organiserUnitIds, u.id, c),
                  }))
                }
                label={`${u.name} (${u.level})`}
              />
            ))}
          </div>
        )}
      </Sheet>
    </div>
  );
}
