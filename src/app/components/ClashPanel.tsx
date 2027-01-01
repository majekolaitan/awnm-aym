import type { Ref } from 'preact';
import { useState } from 'preact/hooks';
import { formatDateRange } from '@shared/format';
import type { ClashSummary } from '@shared/types';
import { Button } from './Button';
import { Icon } from './Icon';
import styles from './ClashPanel.module.css';

export function ClashPanel({
  summary,
  onChangeDate,
  onPublishAnyway,
  publishing,
  panelRef,
}: {
  summary: ClashSummary;
  onChangeDate: () => void;
  onPublishAnyway: () => void;
  publishing?: boolean;
  panelRef?: Ref<HTMLElement>;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section ref={panelRef} tabIndex={-1} class={styles.panel} role="alert">
      <div class={styles.heading}>
        <Icon name="alertTriangle" size={20} />
        <span>Overlapping programmes found</span>
      </div>

      {summary.direct.length > 0 && (
        <div class="stack-2">
          <p><strong>Same unit or above:</strong></p>
          <ul class={styles.list}>
            {summary.direct.map((c) => (
              <li key={`${c.eventId}:${c.occurrenceKey}`} class={styles.item}>
                <strong>{c.title}</strong>
                <div class="muted">
                  {c.unitName} · {formatDateRange(c.startAt, c.endAt, c.allDay)}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {summary.below.length > 0 && (
        <div class="stack-2">
          <p>
            <strong>Below your unit:</strong> {summary.belowSummaryLabel}
          </p>
          <Button
            variant="quiet"
            compact
            aria-expanded={expanded}
            onClick={() => setExpanded((e) => !e)}
          >
            <span>{expanded ? 'Hide list' : 'Show affected programmes'}</span>
          </Button>
          {expanded && (
            <ul class={styles.list}>
              {summary.below.map((c) => (
                <li key={`${c.eventId}:${c.occurrenceKey}`} class={styles.item}>
                  <strong>{c.title}</strong>
                  <div class="muted">
                    {c.unitName} · {formatDateRange(c.startAt, c.endAt, c.allDay)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p>Affected leaders below will get an in-app notice if you publish.</p>

      <div class={styles.actions}>
        <Button variant="secondary" fullWidth autoWidthOnDesktop onClick={onChangeDate}>
          Change date
        </Button>
        <Button
          variant="primary"
          fullWidth
          autoWidthOnDesktop
          loading={publishing}
          loadingText="Publishing..."
          onClick={onPublishAnyway}
        >
          Publish anyway
        </Button>
      </div>
    </section>
  );
}
