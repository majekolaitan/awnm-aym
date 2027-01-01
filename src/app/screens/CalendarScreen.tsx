import { Component, type ComponentChildren } from 'preact';
import { lazy, Suspense } from 'preact/compat';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { AGENDA_BATCH_DAYS, UNIT_LEVEL_LABELS } from '@shared/constants';
import {
  formatLagosDateKey,
  formatMonthHeading,
  lagosLocalToUtcMs,
  pad2,
  parseDateKey,
} from '@shared/format';
import { buildUnitMap, getDefaultFeedUnitIds, isAnyLeader } from '@shared/permissions';
import { expand } from '@shared/recurrence';
import type { EventOccurrence } from '@shared/types';
import { useApp } from '../context';
import { Button } from '../components/Button';
import { Checkbox } from '../components/Field';
import { Icon } from '../components/Icon';
import { AppHeader } from '../components/Nav';
import { Sheet } from '../components/Sheet';
import { ErrorState, ListSkeleton } from '../components/States';
import { AgendaView } from '../components/calendar/AgendaView';
import { MobileMonth } from '../components/calendar/MobileMonth';
import { MobileWeek } from '../components/calendar/MobileWeek';
import styles from './CalendarScreen.module.css';

const DesktopCalendar = lazy(() => import('../components/calendar/DesktopCalendar'));

type CalView = 'month' | 'week' | 'agenda';

interface BoundaryState {
  hasError: boolean;
}

class CalendarErrorBoundary extends Component<
  { fallback: ComponentChildren; children: ComponentChildren },
  BoundaryState
> {
  override state: BoundaryState = { hasError: false };

  static override getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }
  
  override render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function addDaysToDateKey(dateKey: string, delta: number): string {
  const [y, m, d] = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function formatWeekHeading(dateKey: string): string {
  const [y, m, d] = parseDateKey(dateKey);
  const baseUtc = Date.UTC(y, m - 1, d);
  const dow = new Date(baseUtc).getUTCDay();
  const sun = new Date(baseUtc - dow * 86400000);
  const sat = new Date(baseUtc + (6 - dow) * 86400000);
  const fmtShort = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const fmtFull = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `${fmtShort.format(sun)} – ${fmtFull.format(sat)}`;
}

function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 768,
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => setDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return desktop;
}

export function CalendarScreen() {
  const {
    catalogue,
    units,
    categories,
    catalogueLoading,
    catalogueError,
    refreshCatalogue,
    profile,
    extraUnitIds,
    setExtraUnitIds,
  } = useApp();

  const isDesktop = useIsDesktop();
  const todayKey = useMemo(() => formatLagosDateKey(Date.now()), []);

  const readParams = () => {
    const p = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    const v = p.get('view');
    const view: CalView = v === 'week' || v === 'agenda' ? v : 'month';
    const d = p.get('date');
    const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayKey;
    const under = p.get('under') === '1';
    return { view, date, under };
  };

  const initial = useMemo(readParams, []);
  const [view, setView] = useState<CalView>(initial.view);
  const [selectedDateKey, setSelectedDateKey] = useState<string>(initial.date);
  const [includeUnderMine, setIncludeUnderMine] = useState<boolean>(initial.under);
  const [agendaDays, setAgendaDays] = useState<number>(AGENDA_BATCH_DAYS);
  const [unitsSheetOpen, setUnitsSheetOpen] = useState(false);

  // Sync view/date/under into URL query string
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    p.set('view', view);
    p.set('date', selectedDateKey);
    if (includeUnderMine) p.set('under', '1');
    else p.delete('under');
    const nextUrl = `${window.location.pathname}?${p.toString()}`;
    window.history.replaceState(null, '', nextUrl);
  }, [view, selectedDateKey, includeUnderMine]);

  const [selY, selM] = parseDateKey(selectedDateKey);
  const monthZeroIdx = selM - 1;

  const [todayY, todayM, todayD] = parseDateKey(todayKey);
  const isCurrentPeriod = useMemo(() => {
    if (view === 'agenda') return true;
    if (view === 'month') return selY === todayY && selM === todayM;
    const [sy, sm, sd] = parseDateKey(selectedDateKey);
    const selUtc = Date.UTC(sy, sm - 1, sd);
    const dow = new Date(selUtc).getUTCDay();
    const sunUtc = selUtc - dow * 86400000;
    const satUtc = sunUtc + 6 * 86400000;
    const todayUtc = Date.UTC(todayY, todayM - 1, todayD);
    return todayUtc >= sunUtc && todayUtc <= satUtc;
  }, [view, selY, selM, selectedDateKey, todayY, todayM, todayD]);

  const isLeader = profile ? isAnyLeader(profile.assignments, profile.isSuperAdmin) : false;

  const categoriesById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );
  const unitsById = useMemo(() => buildUnitMap(units), [units]);

  const feedUnitIds = useMemo(
    () =>
      getDefaultFeedUnitIds(
        units,
        profile?.districtId,
        profile?.churchId,
        profile?.assignments ?? [],
        includeUnderMine,
        extraUnitIds,
      ),
    [units, profile, includeUnderMine, extraUnitIds],
  );

  // Expand only the visible window
  const { occurrences, eventsByDate } = useMemo(() => {
    if (!catalogue) return { occurrences: [] as EventOccurrence[], eventsByDate: new Map<string, EventOccurrence[]>() };
    const fromMs =
      view === 'agenda'
        ? Date.now()
        : lagosLocalToUtcMs(selY, selM, 1, 0, 0) - 7 * 86400000;
    const toMs =
      view === 'agenda'
        ? Date.now() + agendaDays * 86400000
        : lagosLocalToUtcMs(selY, selM + 1, 1, 0, 0) + 14 * 86400000;

    const list: EventOccurrence[] = [];
    for (const ev of catalogue.events) {
      if (!feedUnitIds.has(ev.unitId)) continue;
      const expanded = expand(ev, ev.exceptions, fromMs, toMs);
      list.push(...expanded);
    }
    list.sort((a, b) => a.startAt - b.startAt);

    const byDate = new Map<string, EventOccurrence[]>();
    const minVisibleKey = formatLagosDateKey(fromMs);
    const maxVisibleKey = formatLagosDateKey(toMs);
    for (const occ of list) {
      const lastKey = formatLagosDateKey(Math.max(occ.startAt, occ.endAt - 1));
      let curKey = occ.date < minVisibleKey ? minVisibleKey : occ.date;
      const endKey = lastKey > maxVisibleKey ? maxVisibleKey : lastKey;
      let steps = 0;
      while (curKey <= endKey && steps < 32) {
        const arr = byDate.get(curKey) ?? [];
        arr.push(occ);
        byDate.set(curKey, arr);
        if (curKey === endKey) break;
        curKey = addDaysToDateKey(curKey, 1);
        steps++;
      }
    }
    return { occurrences: list, eventsByDate: byDate };
  }, [catalogue, feedUnitIds, selY, selM, view, agendaDays]);

  const shiftPeriod = (delta: number) => {
    if (view === 'week') {
      setSelectedDateKey((prev) => addDaysToDateKey(prev, delta * 7));
      return;
    }
    const dt = new Date(Date.UTC(selY, monthZeroIdx + delta, 1));
    setSelectedDateKey(`${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-01`);
  };

  const periodHeading =
    view === 'agenda'
      ? `Upcoming · Next ${agendaDays} days`
      : view === 'week'
        ? formatWeekHeading(selectedDateKey)
        : formatMonthHeading(selY, monthZeroIdx);
  const prevLabel = view === 'week' ? 'Previous week' : 'Previous month';
  const nextLabel = view === 'week' ? 'Next week' : 'Next month';

  const selectableUnits = useMemo(
    () =>
      units.filter(
        (u) => u.active && (u.level === 'zone' || u.level === 'district' || u.level === 'church'),
      ),
    [units],
  );

  const toggleExtraUnit = (id: string, checked: boolean) => {
    if (checked) setExtraUnitIds(Array.from(new Set([...extraUnitIds, id])));
    else setExtraUnitIds(extraUnitIds.filter((x) => x !== id));
  };

  return (
    <div>
      <AppHeader title="Calendar" headingLevel="h1" />

      <div class={styles.toolbar}>
        <div class={styles.monthRow}>
          <span class={styles.monthTitle}>{periodHeading}</span>
          {view !== 'agenda' && (
            <div class={styles.navBtns}>
              {!isCurrentPeriod && (
                <Button
                  variant="quiet"
                  compact
                  onClick={() => setSelectedDateKey(todayKey)}
                >
                  Today
                </Button>
              )}
              <button
                type="button"
                class={styles.navBtn}
                aria-label={prevLabel}
                onClick={() => shiftPeriod(-1)}
              >
                <Icon name="chevronLeft" />
              </button>
              <button
                type="button"
                class={styles.navBtn}
                aria-label={nextLabel}
                onClick={() => shiftPeriod(1)}
              >
                <Icon name="chevronRight" />
              </button>
            </div>
          )}
        </div>

        <div class={styles.segmented} role="tablist" aria-label="Calendar view">
          {(['month', 'week', 'agenda'] as CalView[]).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              class={`${styles.segBtn} ${view === v ? styles.segActive : ''}`}
              onClick={() => setView(v)}
            >
              {v === 'month' ? 'Month' : v === 'week' ? 'Week' : 'Agenda'}
            </button>
          ))}
        </div>

        <div class={styles.filterRow}>
          <button
            type="button"
            class={`${styles.chip} ${extraUnitIds.length > 0 ? styles.chipActive : ''}`}
            onClick={() => setUnitsSheetOpen(true)}
          >
            {extraUnitIds.length > 0 ? `Added units (${extraUnitIds.length})` : 'Add units'}
          </button>
          {isLeader && (
            <button
              type="button"
              class={`${styles.chip} ${includeUnderMine ? styles.chipActive : ''}`}
              onClick={() => setIncludeUnderMine((u) => !u)}
              aria-pressed={includeUnderMine}
            >
              Include units under mine
            </button>
          )}
        </div>
      </div>

      {catalogueLoading && !catalogue ? (
        <div class="container-reading">
          <ListSkeleton count={5} />
        </div>
      ) : catalogueError && !catalogue ? (
        <div class="container-reading">
          <ErrorState message={catalogueError} onRetry={() => void refreshCatalogue(true)} />
        </div>
      ) : view === 'agenda' ? (
        <AgendaView
          occurrences={occurrences}
          categoriesById={categoriesById}
          unitsById={unitsById}
          canLoadMore={agendaDays < 180}
          onLoadMore={() => setAgendaDays((d) => Math.min(186, d + AGENDA_BATCH_DAYS))}
        />
      ) : isDesktop ? (
        <CalendarErrorBoundary
          fallback={
            view === 'week' ? (
              <MobileWeek
                selectedDateKey={selectedDateKey}
                todayKey={todayKey}
                onSelectDate={setSelectedDateKey}
                eventsByDate={eventsByDate}
                categoriesById={categoriesById}
                unitsById={unitsById}
              />
            ) : (
              <MobileMonth
                year={selY}
                monthZeroIdx={monthZeroIdx}
                todayKey={todayKey}
                selectedDateKey={selectedDateKey}
                onSelectDate={setSelectedDateKey}
                eventsByDate={eventsByDate}
                categoriesById={categoriesById}
                unitsById={unitsById}
              />
            )
          }
        >
          <Suspense
            fallback={
              <div class="container-reading">
                <ListSkeleton count={5} />
              </div>
            }
          >
            <DesktopCalendar
              view={view}
              selectedDateKey={selectedDateKey}
              onSelectDate={setSelectedDateKey}
              occurrences={occurrences}
              eventsByDate={eventsByDate}
              categoriesById={categoriesById}
              unitsById={unitsById}
            />
          </Suspense>
        </CalendarErrorBoundary>
      ) : view === 'week' ? (
        <MobileWeek
          selectedDateKey={selectedDateKey}
          todayKey={todayKey}
          onSelectDate={setSelectedDateKey}
          eventsByDate={eventsByDate}
          categoriesById={categoriesById}
          unitsById={unitsById}
        />
      ) : (
        <MobileMonth
          year={selY}
          monthZeroIdx={monthZeroIdx}
          todayKey={todayKey}
          selectedDateKey={selectedDateKey}
          onSelectDate={setSelectedDateKey}
          eventsByDate={eventsByDate}
          categoriesById={categoriesById}
          unitsById={unitsById}
        />
      )}

      <Sheet
        open={unitsSheetOpen}
        title="Add units to your calendar"
        onClose={() => setUnitsSheetOpen(false)}
        footer={
          <Button variant="primary" fullWidth onClick={() => setUnitsSheetOpen(false)}>
            Done
          </Button>
        }
      >
        <div class="stack-2">
          <p class="muted">
            GC, Division, Union and Mission events always show. Pick extra zones, districts or
            churches to follow on this device.
          </p>
          {selectableUnits.length === 0 ? (
            <p class="muted">No zones, districts or churches have been added yet.</p>
          ) : (
            selectableUnits.map((u) => (
              <Checkbox
                key={u.id}
                id={`extra-${u.id}`}
                checked={extraUnitIds.includes(u.id)}
                onChange={(checked) => toggleExtraUnit(u.id, checked)}
                label={`${u.name} (${UNIT_LEVEL_LABELS[u.level]})`}
              />
            ))
          )}
        </div>
      </Sheet>
    </div>
  );
}
