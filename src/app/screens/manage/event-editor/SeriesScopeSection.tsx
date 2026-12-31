import { formatDateTime } from '@shared/format';
import type { EventOccurrence } from '@shared/types';
import { Button } from '../../../components/Button';
import { Field, SelectInput, TextInput } from '../../../components/Field';
import styles from '../EventEditorScreen.module.css';
import type { SeriesEditScope } from './types';

interface Props {
  seriesScope: SeriesEditScope;
  targetOccKey: string;
  upcomingOccurrences: ReadonlyArray<EventOccurrence>;
  onScopeChange: (scope: SeriesEditScope) => void;
  onTargetOccChange: (occKey: string) => void;
  onRequestCancelOccurrence: () => void;
}

export function SeriesScopeSection({
  seriesScope,
  targetOccKey,
  upcomingOccurrences,
  onScopeChange,
  onTargetOccChange,
  onRequestCancelOccurrence,
}: Props) {
  return (
    <section class={styles.scopeBox} aria-label="Series edit scope">
      <strong>Editing a recurring series</strong>
      <div class={styles.scopeTabs}>
        <Button
          variant={seriesScope === 'whole' ? 'primary' : 'secondary'}
          compact
          onClick={() => onScopeChange('whole')}
        >
          Whole series
        </Button>
        <Button
          variant={seriesScope === 'single' ? 'primary' : 'secondary'}
          compact
          onClick={() => onScopeChange('single')}
        >
          This occurrence only
        </Button>
        <Button
          variant={seriesScope === 'following' ? 'primary' : 'secondary'}
          compact
          onClick={() => onScopeChange('following')}
        >
          This and following
        </Button>
      </div>
      {seriesScope !== 'whole' && (
        <Field
          id="ev-target-occ"
          label="Which occurrence date"
          hint="Only upcoming occurrences can be changed."
          required
        >
          {upcomingOccurrences.length > 0 ? (
            <SelectInput
              id="ev-target-occ"
              value={targetOccKey}
              onChange={(e) => onTargetOccChange((e.currentTarget as HTMLSelectElement).value)}
            >
              {upcomingOccurrences.map((occ) => (
                <option key={occ.occurrenceKey} value={occ.occurrenceKey}>
                  {formatDateTime(occ.startAt, 'Africa/Lagos', !occ.allDay)}
                  {occ.cancelled ? ' (cancelled)' : ''}
                </option>
              ))}
            </SelectInput>
          ) : (
            <TextInput
              id="ev-target-occ"
              type="datetime-local"
              value={targetOccKey}
              onInput={(e) => onTargetOccChange((e.currentTarget as HTMLInputElement).value)}
            />
          )}
        </Field>
      )}
      {seriesScope === 'single' && (
        <Button variant="danger" compact onClick={onRequestCancelOccurrence}>
          Cancel just this date
        </Button>
      )}
    </section>
  );
}