import { WEEKDAY_FULL, WEEKDAY_SHORT } from '@shared/constants';
import type { RecurrenceFrequency, RecurrenceRule } from '@shared/types';
import { Checkbox, Field, SelectInput, TextInput } from '../../../components/Field';
import styles from '../EventEditorScreen.module.css';
import type { EventFormState, UpdateForm } from './types';

interface Props {
  form: EventFormState;
  updateForm: UpdateForm;
  disableRepeatToggle: boolean;
}

export function RecurrenceSection({ form, updateForm, disableRepeatToggle }: Props) {
  const maxInterval = form.freq === 'weekly' ? 4 : form.freq === 'daily' ? 30 : 12;
  const intervalLabel =
    form.freq === 'weekly'
      ? 'Every N weeks (1–4)'
      : form.freq === 'daily'
        ? 'Every N days (1–30)'
        : 'Every N months (1–12)';

  return (
    <div class="stack-3">
      <Checkbox
        id="ev-repeat"
        checked={form.repeats}
        disabled={disableRepeatToggle}
        onChange={(repeats) => updateForm({ repeats })}
        label="Repeats (recurring programme)"
      />
      {form.repeats && (
        <div class="stack-3">
          <Field id="ev-freq" label="Repeat pattern">
            <SelectInput
              id="ev-freq"
              value={form.freq}
              onChange={(e) =>
                updateForm({
                  freq: (e.currentTarget as HTMLSelectElement).value as RecurrenceFrequency,
                })
              }
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly_date">Monthly on date</option>
              <option value="monthly_nth">Monthly on weekday</option>
            </SelectInput>
          </Field>
          <Field id="ev-interval" label={intervalLabel}>
            <TextInput
              id="ev-interval"
              type="number"
              min={1}
              max={maxInterval}
              value={form.interval}
              onInput={(e) =>
                updateForm({
                  interval: Number((e.currentTarget as HTMLInputElement).value) || 1,
                })
              }
            />
          </Field>
          {form.freq === 'weekly' && (
            <div class={styles.weekdayRow} role="group" aria-label="Repeat on days">
              {WEEKDAY_SHORT.map((lbl, idx) => {
                const active = form.weekdays.includes(idx);
                return (
                  <button
                    key={lbl}
                    type="button"
                    aria-pressed={active}
                    class={`${styles.dayPill} ${active ? styles.dayPillActive : ''}`}
                    onClick={() =>
                      updateForm({
                        weekdays: active
                          ? form.weekdays.filter((x) => x !== idx)
                          : Array.from(new Set([...form.weekdays, idx])),
                      })
                    }
                  >
                    {lbl}
                  </button>
                );
              })}
              {form.weekdays.length === 0 && (
                <p class="muted">Pick at least one weekday.</p>
              )}
            </div>
          )}
          {form.freq === 'monthly_date' && (
            <Field
              id="ev-dom"
              label="Day of month (1–31)"
              hint="Months without that date are skipped."
            >
              <TextInput
                id="ev-dom"
                type="number"
                min={1}
                max={31}
                value={form.dayOfMonth}
                onInput={(e) =>
                  updateForm({
                    dayOfMonth: Number((e.currentTarget as HTMLInputElement).value) || 1,
                  })
                }
              />
            </Field>
          )}
          {form.freq === 'monthly_nth' && (
            <div class="stack-3">
              <Field id="ev-nth" label="Which week of the month">
                <SelectInput
                  id="ev-nth"
                  value={String(form.nth)}
                  onChange={(e) =>
                    updateForm({
                      nth: Number((e.currentTarget as HTMLSelectElement).value) as
                        | 1
                        | 2
                        | 3
                        | 4
                        | -1,
                    })
                  }
                >
                  <option value="1">1st</option>
                  <option value="2">2nd</option>
                  <option value="3">3rd</option>
                  <option value="4">4th</option>
                  <option value="-1">Last</option>
                </SelectInput>
              </Field>
              <Field id="ev-mwd" label="Weekday">
                <SelectInput
                  id="ev-mwd"
                  value={String(form.monthlyWeekday)}
                  onChange={(e) =>
                    updateForm({
                      monthlyWeekday: Number((e.currentTarget as HTMLSelectElement).value),
                    })
                  }
                >
                  {WEEKDAY_FULL.map((name, idx) => (
                    <option key={name} value={String(idx)}>
                      {name}
                    </option>
                  ))}
                </SelectInput>
              </Field>
            </div>
          )}
          <Field id="ev-endmode" label="Ends">
            <SelectInput
              id="ev-endmode"
              value={form.endMode}
              onChange={(e) =>
                updateForm({
                  endMode: (e.currentTarget as HTMLSelectElement)
                    .value as RecurrenceRule['endMode'],
                })
              }
            >
              <option value="never">Never</option>
              <option value="until_date">On date</option>
              <option value="count">After number of times</option>
            </SelectInput>
          </Field>
          {form.endMode === 'until_date' && (
            <Field id="ev-until" label="End date">
              <TextInput
                id="ev-until"
                type="date"
                value={form.untilDate}
                onInput={(e) =>
                  updateForm({ untilDate: (e.currentTarget as HTMLInputElement).value })
                }
              />
            </Field>
          )}
          {form.endMode === 'count' && (
            <Field id="ev-count" label="Occurrences (max 520)">
              <TextInput
                id="ev-count"
                type="number"
                min={1}
                max={520}
                value={form.count}
                onInput={(e) =>
                  updateForm({ count: Number((e.currentTarget as HTMLInputElement).value) || 1 })
                }
              />
            </Field>
          )}
        </div>
      )}
    </div>
  );
}