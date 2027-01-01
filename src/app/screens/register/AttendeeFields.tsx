import { useEffect, useRef } from 'preact/hooks';
import { AGE_GROUP_LABELS, CONSENT_TEXT_GUARDIAN } from '@shared/constants';
import type { AgeGroup, Gender } from '@shared/types';
import { Button } from '../../components/Button';
import { Checkbox, Field, SelectInput, TextInput } from '../../components/Field';
import { Banner } from '../../components/States';
import styles from '../RegisterScreen.module.css';
import {
  isEffectiveUnder18,
  needsUnder18Ask,
  type AttendeeDraft,
  type RegistrationMode,
} from './types';

interface Props {
  att: AttendeeDraft;
  idx: number;
  mode: RegistrationMode;
  totalCount: number;
  isLast: boolean;
  hasError?: boolean;
  fieldErrors: Record<string, string>;
  onChange: (patch: Partial<AttendeeDraft>) => void;
  onRemove: () => void;
}

export function AttendeeFields({
  att,
  idx,
  mode,
  totalCount,
  isLast,
  hasError,
  fieldErrors,
  onChange,
  onRemove,
}: Props) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    if (hasError && detailsRef.current) {
      detailsRef.current.open = true;
    }
  }, [hasError, fieldErrors]);

  const showAsk = mode !== 'self' && needsUnder18Ask(att.ageGroup);
  const u18 = mode !== 'self' && isEffectiveUnder18(att);

  const fields = (
    <div class="stack-3">
      <Field
        id={`att-name-${idx}`}
        label="Full name"
        required
        error={fieldErrors[`attendees.${idx}.name`]}
      >
        <TextInput
          id={`att-name-${idx}`}
          required
          invalid={Boolean(fieldErrors[`attendees.${idx}.name`])}
          value={att.name}
          onInput={(e) => onChange({ name: (e.currentTarget as HTMLInputElement).value })}
        />
      </Field>

      <Field id={`att-gender-${idx}`} label="Gender" required>
        <SelectInput
          id={`att-gender-${idx}`}
          value={att.gender}
          onChange={(e) =>
            onChange({ gender: (e.currentTarget as HTMLSelectElement).value as Gender })
          }
        >
          <option value="male">Male</option>
          <option value="female">Female</option>
        </SelectInput>
      </Field>

      <Field id={`att-age-${idx}`} label="Age group" required>
        <SelectInput
          id={`att-age-${idx}`}
          value={att.ageGroup}
          onChange={(e) =>
            onChange({ ageGroup: (e.currentTarget as HTMLSelectElement).value as AgeGroup })
          }
        >
          {(Object.keys(AGE_GROUP_LABELS) as AgeGroup[])
            .filter((g) => mode !== 'self' || (g !== 'adventurer' && g !== 'pathfinder'))
            .map((g) => (
              <option key={g} value={g}>
                {AGE_GROUP_LABELS[g]}
              </option>
            ))}
        </SelectInput>
      </Field>

      {showAsk && (
        <Checkbox
          id={`att-u18-${idx}`}
          checked={att.under18}
          onChange={(under18) => onChange({ under18 })}
          label="This person is under 18 years old"
        />
      )}

      {mode === 'group' && (
        <Field
          id={`att-phone-${idx}`}
          label={u18 ? 'Phone (optional)' : 'Phone number'}
          error={fieldErrors[`attendees.${idx}.phone`]}
        >
          <TextInput
            id={`att-phone-${idx}`}
            type="tel"
            invalid={Boolean(fieldErrors[`attendees.${idx}.phone`])}
            value={att.phone}
            onInput={(e) => onChange({ phone: (e.currentTarget as HTMLInputElement).value })}
          />
        </Field>
      )}

      {u18 && (
        <div class="stack-3">
          <Banner tone="info" icon="shield">
            Guardian details and consent are required for under-18s.
          </Banner>
          <Field
            id={`g-name-${idx}`}
            label="Guardian full name"
            required
            error={fieldErrors[`attendees.${idx}.guardianName`]}
          >
            <TextInput
              id={`g-name-${idx}`}
              required
              invalid={Boolean(fieldErrors[`attendees.${idx}.guardianName`])}
              value={att.guardianName}
              onInput={(e) =>
                onChange({ guardianName: (e.currentTarget as HTMLInputElement).value })
              }
            />
          </Field>
          <Field
            id={`g-phone-${idx}`}
            label="Guardian phone number"
            required
            error={fieldErrors[`attendees.${idx}.guardianPhone`]}
          >
            <TextInput
              id={`g-phone-${idx}`}
              type="tel"
              required
              invalid={Boolean(fieldErrors[`attendees.${idx}.guardianPhone`])}
              value={att.guardianPhone}
              onInput={(e) =>
                onChange({ guardianPhone: (e.currentTarget as HTMLInputElement).value })
              }
            />
          </Field>
          <Checkbox
            id={`g-consent-${idx}`}
            checked={att.guardianConsent}
            onChange={(guardianConsent) => onChange({ guardianConsent })}
            label={CONSENT_TEXT_GUARDIAN}
            error={fieldErrors[`attendees.${idx}.guardianConsent`]}
          />
        </div>
      )}

      {mode === 'group' && totalCount > 1 && (
        <Button variant="danger" compact onClick={onRemove}>
          Remove person
        </Button>
      )}
    </div>
  );

  if (mode === 'group') {
    return (
      <details
        ref={detailsRef}
        open={isLast || !att.name.trim() || Boolean(hasError)}
        class={styles.attendeeCard}
      >
        <summary class={styles.attendeeSummary}>
          {idx + 1}. {att.name || 'Attendee'}
        </summary>
        <div class={styles.attendeeBody}>{fields}</div>
      </details>
    );
  }

  return (
    <fieldset class={`stack-3 ${styles.attendeeFieldset}`}>
      <legend class={styles.attendeeLegend}>Your details</legend>
      {fields}
    </fieldset>
  );
}