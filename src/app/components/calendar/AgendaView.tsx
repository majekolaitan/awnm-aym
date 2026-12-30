import { formatDayHeading, parseDateKey } from '@shared/format';
import type { Category, EventOccurrence, Unit } from '@shared/types';
import { Button } from '../Button';
import { EventRow } from '../EventRow';
import { EmptyState } from '../States';
import styles from './Calendar.module.css';

export function AgendaView({
  occurrences,
  categoriesById,
  unitsById,
  onLoadMore,
  canLoadMore,
}: {
  occurrences: ReadonlyArray<EventOccurrence>;
  categoriesById: Map<string, Category>;
  unitsById: Map<string, Unit>;
  onLoadMore?: () => void;
  canLoadMore?: boolean;
}) {
  if (occurrences.length === 0) {
    return <EmptyState icon="calendar" message="No upcoming programmes in this date window." />;
  }

  const grouped = new Map<string, EventOccurrence[]>();
  for (const occ of occurrences) {
    const list = grouped.get(occ.date) ?? [];
    list.push(occ);
    grouped.set(occ.date, list);
  }
  const dateKeys = Array.from(grouped.keys()).sort();

  return (
    <div>
      {dateKeys.map((dateKey) => {
        const [y, m, d] = parseDateKey(dateKey);
        const isSat = new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 6;
        const list = grouped.get(dateKey) ?? [];
        return (
          <section key={dateKey}>
            <div class={`${styles.daySectionHeader} ${isSat ? styles.daySectionSabbath : ''}`}>
              {formatDayHeading(dateKey)}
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
      })}
      {canLoadMore && onLoadMore && (
        <div class={styles.loadMoreWrap}>
          <Button variant="secondary" onClick={onLoadMore}>
            Load next 60 days
          </Button>
        </div>
      )}
    </div>
  );
}
