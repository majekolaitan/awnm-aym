import { WEEKDAY_SHORT } from '@shared/constants';
import { catDataAttr, formatDayHeading, pad2, parseDateKey } from '@shared/format';
import type { Category, EventOccurrence, Unit } from '@shared/types';
import { EventRow } from '../EventRow';
import { EmptyState } from '../States';
import styles from './Calendar.module.css';

export function MobileWeek({
  selectedDateKey,
  todayKey,
  onSelectDate,
  eventsByDate,
  categoriesById,
  unitsById,
}: {
  selectedDateKey: string;
  todayKey: string;
  onSelectDate: (key: string) => void;
  eventsByDate: Map<string, EventOccurrence[]>;
  categoriesById: Map<string, Category>;
  unitsById: Map<string, Unit>;
}) {
  const [y, m, d] = parseDateKey(selectedDateKey);
  const baseUtc = Date.UTC(y, m - 1, d);
  const dow = new Date(baseUtc).getUTCDay();
  const sundayUtc = baseUtc - dow * 86400000;

  const days = Array.from({ length: 7 }).map((_, idx) => {
    const dt = new Date(sundayUtc + idx * 86400000);
    const key = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    return { key, day: dt.getUTCDate(), label: WEEKDAY_SHORT[idx] ?? '', isSaturday: idx === 6 };
  });

  const anyEvents = days.some((day) => (eventsByDate.get(day.key) ?? []).length > 0);

  return (
    <div>
      <div class={styles.weekStrip}>
        {days.map((day) => {
          const list = eventsByDate.get(day.key) ?? [];
          const isSelected = day.key === selectedDateKey;
          const isToday = day.key === todayKey;
          const countLabel =
            list.length === 0 ? 'no events' : list.length === 1 ? '1 event' : `${list.length} events`;
          const aria = `${formatDayHeading(day.key)}, ${countLabel}${isSelected ? ', selected' : ''}`;
          return (
            <button
              key={day.key}
              type="button"
              class={[
                styles.weekDayBtn,
                day.isSaturday ? styles.sabbathCol : '',
                isToday ? styles.today : '',
                isSelected ? styles.selected : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => onSelectDate(day.key)}
              aria-label={aria}
              aria-pressed={isSelected}
            >
              <span>{day.label}</span>
              <span class={`${styles.dayNum} tabular`}>{day.day}</span>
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
          );
        })}
      </div>

      {!anyEvents ? (
        <EmptyState icon="calendar" message="No programmes scheduled this week." />
      ) : (
        days.map((day) => {
          const list = eventsByDate.get(day.key) ?? [];
          if (list.length === 0) return null;
          return (
            <section key={day.key}>
              <div class={`${styles.daySectionHeader} ${day.isSaturday ? styles.daySectionSabbath : ''}`}>
                {formatDayHeading(day.key)}
              </div>
              {list.map((occ) => (
                <EventRow
                  key={`${occ.eventId}:${occ.occurrenceKey}`}
                  occurrence={occ}
                  category={categoriesById.get(occ.categoryId)}
                  unit={unitsById.get(occ.unitId)}
                />
              ))}
            </section>
          );
        })
      )}
    </div>
  );
}
