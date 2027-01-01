import { useEffect, useMemo, useRef } from 'preact/hooks';
import { Calendar, type EventInput } from 'fullcalendar';
import classicThemePlugin from 'fullcalendar/themes/classic';
import dayGridPlugin from 'fullcalendar/daygrid';
import timeGridPlugin from 'fullcalendar/timegrid';
import interactionPlugin from 'fullcalendar/interaction';
import 'fullcalendar/skeleton.css';
import 'fullcalendar/themes/classic/theme.css';
import 'fullcalendar/themes/classic/palette.css';
import 'temporal-polyfill/global';
import { APP_TIMEZONE } from '@shared/constants';
import { catDataAttr, formatDayHeading, formatLagosDateKey, pad2, parseDateKey } from '@shared/format';
import type { Category, EventOccurrence, Unit } from '@shared/types';
import { EventRow } from '../EventRow';
import { EmptyState } from '../States';
import styles from './Calendar.module.css';

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function toEventInputs(
  occurrences: ReadonlyArray<EventOccurrence>,
  categoriesById: Map<string, Category>,
): EventInput[] {
  return occurrences.map((occ) => {
    const cat = categoriesById.get(occ.categoryId);
    const catHex = cat ? catDataAttr(cat.colour) : '4B5563';
    const endDateExclusive = occ.allDay
      ? addDaysToDateKey(formatLagosDateKey(Math.max(occ.startAt, occ.endAt - 1)), 1)
      : undefined;

    return {
      id: `${occ.eventId}:${occ.occurrenceKey}`,
      title: occ.cancelled ? `[Cancelled] ${occ.title}` : occ.title,
      start: occ.allDay ? occ.date : new Date(occ.startAt),
      end: occ.allDay ? endDateExclusive : new Date(occ.endAt),
      allDay: occ.allDay,
      className: [styles.fcEvent, occ.cancelled ? styles.fcEventCancelled : '']
        .filter((c): c is string => Boolean(c))
        .join(' '),
      extendedProps: {
        dateKey: occ.date,
        catHex,
      },
    };
  });
}

function markSabbath(info: { dow: number; el: HTMLElement }): void {
  if (info.dow === 6) {
    if (styles.fcSabbath) info.el.classList.add(styles.fcSabbath);
    info.el.setAttribute('data-sabbath', 'true');
  }
}

function syncSelectedDay(host: HTMLDivElement | null, dateKey: string): void {
  if (!host || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
  const prev = host.querySelectorAll('[data-selected="true"]');
  prev.forEach((el) => el.removeAttribute('data-selected'));
  const next = host.querySelectorAll(`[data-date="${dateKey}"]`);
  next.forEach((el) => el.setAttribute('data-selected', 'true'));
}

/**
 * Lazy-loaded from >= 768px only (Spec D13).
 * Uses FullCalendar v7 MIT package with classic theme CSS mapped to app tokens.
 */
export default function DesktopCalendar({
  view,
  selectedDateKey,
  onSelectDate,
  occurrences,
  eventsByDate,
  categoriesById,
  unitsById,
}: {
  view: 'month' | 'week';
  selectedDateKey: string;
  onSelectDate: (key: string) => void;
  occurrences: ReadonlyArray<EventOccurrence>;
  eventsByDate: Map<string, EventOccurrence[]>;
  categoriesById: Map<string, Category>;
  unitsById: Map<string, Unit>;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const calRef = useRef<Calendar | null>(null);
  const onSelectDateRef = useRef(onSelectDate);
  onSelectDateRef.current = onSelectDate;
  const selectedDateKeyRef = useRef(selectedDateKey);
  selectedDateKeyRef.current = selectedDateKey;

  const eventInputs = useMemo(
    () => toEventInputs(occurrences, categoriesById),
    [occurrences, categoriesById],
  );

  useEffect(() => {
    if (!hostRef.current) return;

    const cal = new Calendar(hostRef.current, {
      plugins: [classicThemePlugin, dayGridPlugin, timeGridPlugin, interactionPlugin],
      timeZone: APP_TIMEZONE,
      initialView: view === 'week' ? 'timeGridWeek' : 'dayGridMonth',
      initialDate: selectedDateKey,
      firstDay: 0, // Sunday first so Sabbath closes the week
      headerToolbar: false,
      height: 'auto',
      dayMaxEvents: 3,
      events: eventInputs,
      dayHeaderDidMount: markSabbath,
      dayCellDidMount: markSabbath,
      dayLaneDidMount: markSabbath,
      datesSet: () => {
        syncSelectedDay(hostRef.current, selectedDateKeyRef.current);
      },
      eventDidMount: (info) => {
        const catHex = info.event.extendedProps['catHex'];
        if (typeof catHex === 'string' && catHex.length > 0) {
          info.el.setAttribute('data-cat', catHex);
        }
      },
      dateClick: (info) => {
        onSelectDateRef.current(info.dateStr.slice(0, 10));
      },
      eventClick: (info) => {
        const dateKey = info.event.extendedProps['dateKey'];
        if (typeof dateKey === 'string' && dateKey.length >= 10) {
          onSelectDateRef.current(dateKey.slice(0, 10));
        } else if (info.event.start) {
          onSelectDateRef.current(formatLagosDateKey(info.event.start.getTime()));
        }
      },
    });

    cal.render();
    syncSelectedDay(hostRef.current, selectedDateKeyRef.current);
    calRef.current = cal;
    return () => {
      cal.destroy();
      calRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!calRef.current) return;
    calRef.current.setOption('events', eventInputs);
  }, [eventInputs]);

  useEffect(() => {
    if (!calRef.current) return;
    const targetView = view === 'week' ? 'timeGridWeek' : 'dayGridMonth';
    if (calRef.current.view.type !== targetView) {
      calRef.current.changeView(targetView, selectedDateKey);
      syncSelectedDay(hostRef.current, selectedDateKey);
    }
  }, [view]);

  useEffect(() => {
    const cal = calRef.current;
    if (!cal) return;
    const viewStartKey = formatLagosDateKey(cal.view.currentStart.getTime());
    const viewLastKey = formatLagosDateKey(cal.view.currentEnd.getTime() - 1);
    if (selectedDateKey < viewStartKey || selectedDateKey > viewLastKey) {
      cal.gotoDate(selectedDateKey);
    }
    syncSelectedDay(hostRef.current, selectedDateKey);
  }, [selectedDateKey]);

  const selectedEvents = eventsByDate.get(selectedDateKey) ?? [];
  const [sy, sm, sd] = parseDateKey(selectedDateKey);
  const selectedIsSat = new Date(Date.UTC(sy, sm - 1, sd)).getUTCDay() === 6;

  return (
    <div class={styles.desktopWrap}>
      <div class={styles.desktopCal}>
        <div ref={hostRef} />
      </div>

      <aside class={styles.sidePanel} aria-label={`Selected day: ${formatDayHeading(selectedDateKey)}`}>
        <div class={`${styles.daySectionHeader} ${selectedIsSat ? styles.daySectionSabbath : ''}`}>
          {formatDayHeading(selectedDateKey)}
        </div>
        {selectedEvents.length === 0 ? (
          <EmptyState icon="calendar" message="No programmes scheduled for this day." />
        ) : (
          selectedEvents.map((occ) => (
            <EventRow
              key={`${occ.eventId}:${occ.occurrenceKey}`}
              occurrence={occ}
              category={categoriesById.get(occ.categoryId)}
              unit={unitsById.get(occ.unitId)}
            />
          ))
        )}
      </aside>
    </div>
  );
}
