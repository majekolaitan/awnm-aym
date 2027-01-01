import { WEEKDAY_SHORT } from '@shared/constants';
import { catDataAttr, formatDayHeading, pad2, parseDateKey } from '@shared/format';
import type { Category, EventOccurrence, Unit } from '@shared/types';
import { EventRow } from '../EventRow';
import { EmptyState } from '../States';
import styles from './Calendar.module.css';

interface GridDay {
  key: string;
  day: number;
  inMonth: boolean;
  isSaturday: boolean;
}

function buildMonthGrid(year: number, monthZeroIdx: number): GridDay[] {
  const firstDow = new Date(Date.UTC(year, monthZeroIdx, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthZeroIdx + 1, 0)).getUTCDate();
  const prevMonthDays = new Date(Date.UTC(year, monthZeroIdx, 0)).getUTCDate();

  const cells: GridDay[] = [];
  for (let i = firstDow - 1; i >= 0; i--) {
    const d = prevMonthDays - i;
    const prevDate = new Date(Date.UTC(year, monthZeroIdx - 1, d));
    cells.push({
      key: `${prevDate.getUTCFullYear()}-${pad2(prevDate.getUTCMonth() + 1)}-${pad2(d)}`,
      day: d,
      inMonth: false,
      isSaturday: cells.length % 7 === 6,
    });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      key: `${year}-${pad2(monthZeroIdx + 1)}-${pad2(d)}`,
      day: d,
      inMonth: true,
      isSaturday: cells.length % 7 === 6,
    });
  }
  let nextDay = 1;
  while (cells.length % 7 !== 0) {
    const nextDate = new Date(Date.UTC(year, monthZeroIdx + 1, nextDay));
    cells.push({
      key: `${nextDate.getUTCFullYear()}-${pad2(nextDate.getUTCMonth() + 1)}-${pad2(nextDay)}`,
      day: nextDay,
      inMonth: false,
      isSaturday: cells.length % 7 === 6,
    });
    nextDay++;
  }
  return cells;
}

export function MobileMonth({
  year,
  monthZeroIdx,
  todayKey,
  selectedDateKey,
  onSelectDate,
  eventsByDate,
  categoriesById,
  unitsById,
}: {
  year: number;
  monthZeroIdx: number;
  todayKey: string;
  selectedDateKey: string;
  onSelectDate: (key: string) => void;
  eventsByDate: Map<string, EventOccurrence[]>;
  categoriesById: Map<string, Category>;
  unitsById: Map<string, Unit>;
}) {
  const cells = buildMonthGrid(year, monthZeroIdx);
  const weeks: GridDay[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }
  const selectedEvents = eventsByDate.get(selectedDateKey) ?? [];
  const [sy, sm, sd] = parseDateKey(selectedDateKey);
  const selectedIsSat = new Date(Date.UTC(sy, sm - 1, sd)).getUTCDay() === 6;

  return (
    <div>
      <div class={styles.gridWrap}>
        <div class={styles.weekdays} aria-hidden="true">
          {WEEKDAY_SHORT.map((label, idx) => (
            <div key={label} class={`${styles.weekday} ${idx === 6 ? styles.sabbathCol : ''}`}>
              {label}
            </div>
          ))}
        </div>

        <div class={styles.daysGrid} role="grid" aria-label="Month calendar">
          {weeks.map((week, wIdx) => (
            <div key={week[0]?.key ?? wIdx} class={styles.daysRow} role="row">
              {week.map((cell) => {
                const list = eventsByDate.get(cell.key) ?? [];
                const isSelected = cell.key === selectedDateKey;
                const isToday = cell.key === todayKey;
                const countLabel =
                  list.length === 0
                    ? 'no events'
                    : list.length === 1
                      ? '1 event'
                      : `${list.length} events`;
                const aria = `${formatDayHeading(cell.key)}, ${countLabel}${isSelected ? ', selected' : ''}`;

                return (
                  <div
                    key={cell.key}
                    role="gridcell"
                    aria-selected={isSelected}
                    class={styles.gridCell}
                  >
                    <button
                      type="button"
                      class={[
                        styles.dayCell,
                        cell.isSaturday ? styles.sabbathCol : '',
                        !cell.inMonth ? styles.dayCellOutside : '',
                        isToday ? styles.today : '',
                        isSelected ? styles.selected : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      aria-label={aria}
                      onClick={() => onSelectDate(cell.key)}
                    >
                      <span class={`${styles.dayNum} tabular`}>{cell.day}</span>
                      <span class={styles.dotsRow} aria-hidden="true">
                        {list.slice(0, 3).map((occ) => {
                          const cat = categoriesById.get(occ.categoryId);
                          return (
                            <span
                              key={`${occ.eventId}:${occ.occurrenceKey}`}
                              class={styles.dot}
                              data-cat={cat ? catDataAttr(cat.colour) : '4B5563'}
                            />
                          );
                        })}
                        {list.length > 3 && <span class={styles.plusDot}>+</span>}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <section aria-label={`Events on ${formatDayHeading(selectedDateKey)}`}>
        <div class={`${styles.daySectionHeader} ${selectedIsSat ? styles.daySectionSabbath : ''}`}>
          {formatDayHeading(selectedDateKey)}
        </div>
        {selectedEvents.length === 0 ? (
          <EmptyState icon="calendar" message="No programmes scheduled for this day." />
        ) : (
          <div>
            {selectedEvents.map((occ) => (
              <EventRow
                key={`${occ.eventId}:${occ.occurrenceKey}`}
                occurrence={occ}
                category={categoriesById.get(occ.categoryId)}
                unit={unitsById.get(occ.unitId)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
