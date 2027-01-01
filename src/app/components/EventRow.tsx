import {
  catDataAttr,
  formatDateTime,
  formatTimeOnly,
  getEventPath,
  toZoneDate,
} from '@shared/format';
import type { Category, EventOccurrence, Unit } from '@shared/types';
import { EventStatusBadge } from './Badge';
import styles from './EventRow.module.css';

export function EventRow({
  occurrence,
  category,
  unit,
  showDate = false,
}: {
  occurrence: EventOccurrence;
  category: Category | undefined;
  unit: Unit | undefined;
  showDate?: boolean;
}) {
  const catHex = category ? catDataAttr(category.colour) : '4B5563';
  const href = getEventPath(occurrence.slug, occurrence.code, occurrence.isSeries ? occurrence.date : undefined);
  const where = occurrence.onlineOnly
    ? 'Online'
    : [occurrence.venue, occurrence.town].filter(Boolean).join(', ');
  const timeLabel = formatTimeOnly(occurrence.startAt, occurrence.allDay, occurrence.timezone);
  let datePrefix = '';
  if (showDate) {
    const currentYear = toZoneDate(Date.now(), occurrence.timezone).getFullYear();
    const occYear = toZoneDate(occurrence.startAt, occurrence.timezone).getFullYear();
    const fullDate = formatDateTime(occurrence.startAt, occurrence.timezone, false);
    datePrefix = `${occYear === currentYear ? fullDate.replace(` ${occYear}`, '') : fullDate} · `;
  }

  return (
    <a href={href} class={styles.row} data-cat={catHex}>
      <span class={styles.bar} aria-hidden="true" />
      <div class={styles.content}>
        <div class={styles.metaTop}>
          <span class={`${styles.time} tabular`}>
            {datePrefix}
            {timeLabel}
          </span>
          {category && <span>{category.name}</span>}
          {occurrence.cancelled && <EventStatusBadge status="cancelled" />}
        </div>
        <div class={`${styles.title} ${occurrence.cancelled ? styles.cancelledTitle : ''}`}>
          {occurrence.title}
        </div>
        <div class={styles.sub}>
          {[where, unit?.name].filter(Boolean).join(' · ')}
        </div>
      </div>
    </a>
  );
}
