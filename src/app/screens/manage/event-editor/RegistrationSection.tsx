import { Checkbox, Field, SelectInput, TextInput } from '../../../components/Field';
import type { EventFormState, UpdateForm } from './types';

interface Props {
  form: EventFormState;
  updateForm: UpdateForm;
  fieldErrors: Record<string, string>;
}

export function RegistrationSection({ form, updateForm, fieldErrors }: Props) {
  return (
    <section class="stack-3">
      <h2>Registration</h2>
      <Checkbox
        id="ev-reg-en"
        checked={form.regEnabled}
        onChange={(regEnabled) => updateForm({ regEnabled })}
        label="Turn on registration"
      />
      {form.regEnabled && (
        <>
          <Field id="ev-elig" label="Who may register">
            <SelectInput
              id="ev-elig"
              value={form.eligibility}
              onChange={(e) =>
                updateForm({
                  eligibility: (e.currentTarget as HTMLSelectElement).value as
                    | 'public'
                    | 'members'
                    | 'leaders',
                })
              }
            >
              <option value="public">Public (anyone)</option>
              <option value="members">Members only</option>
              <option value="leaders">Leaders only</option>
            </SelectInput>
          </Field>
          <Field id="ev-cap" label="Capacity (blank = unlimited)">
            <TextInput
              id="ev-cap"
              type="number"
              min={1}
              value={form.capacity}
              onInput={(e) => updateForm({ capacity: (e.currentTarget as HTMLInputElement).value })}
            />
          </Field>
          {form.repeats ? (
            <Field id="ev-open-days" label="Open registration N days before each date">
              <TextInput
                id="ev-open-days"
                type="number"
                min={1}
                max={60}
                value={form.seriesOpensDays}
                onInput={(e) =>
                  updateForm({ seriesOpensDays: (e.currentTarget as HTMLInputElement).value })
                }
              />
            </Field>
          ) : (
            <>
              <Field id="ev-reg-opens" label="Registration opens (optional, Africa/Lagos)">
                <TextInput
                  id="ev-reg-opens"
                  type="datetime-local"
                  value={form.regOpensInput}
                  onInput={(e) =>
                    updateForm({ regOpensInput: (e.currentTarget as HTMLInputElement).value })
                  }
                />
              </Field>
              <Field id="ev-reg-closes" label="Registration closes (optional, Africa/Lagos)">
                <TextInput
                  id="ev-reg-closes"
                  type="datetime-local"
                  value={form.regClosesInput}
                  onInput={(e) =>
                    updateForm({ regClosesInput: (e.currentTarget as HTMLInputElement).value })
                  }
                />
              </Field>
            </>
          )}
          <Field id="ev-fee" label="Fee per person (₦, 0 for free)">
            <TextInput
              id="ev-fee"
              type="number"
              min={0}
              max={1000000}
              value={form.feeNaira}
              onInput={(e) => updateForm({ feeNaira: (e.currentTarget as HTMLInputElement).value })}
            />
          </Field>
          {Number(form.feeNaira) > 0 && (
            <>
              <Field id="ev-hold" label="Payment hold hours (blank = off, 1–168)">
                <TextInput
                  id="ev-hold"
                  type="number"
                  min={1}
                  max={168}
                  value={form.holdHours}
                  onInput={(e) =>
                    updateForm({ holdHours: (e.currentTarget as HTMLInputElement).value })
                  }
                />
              </Field>
              <Field id="ev-bname" label="Bank name" required error={fieldErrors['bank.bankName']}>
                <TextInput
                  id="ev-bname"
                  invalid={Boolean(fieldErrors['bank.bankName'])}
                  value={form.bankName}
                  onInput={(e) =>
                    updateForm({ bankName: (e.currentTarget as HTMLInputElement).value })
                  }
                />
              </Field>
              <Field id="ev-baname" label="Account name" required error={fieldErrors['bank.accountName']}>
                <TextInput
                  id="ev-baname"
                  invalid={Boolean(fieldErrors['bank.accountName'])}
                  value={form.accountName}
                  onInput={(e) =>
                    updateForm({ accountName: (e.currentTarget as HTMLInputElement).value })
                  }
                />
              </Field>
              <Field
                id="ev-banum"
                label="Account number (10 digits)"
                required
                error={fieldErrors['bank.accountNumber']}
              >
                <TextInput
                  id="ev-banum"
                  inputMode="numeric"
                  maxLength={10}
                  invalid={Boolean(fieldErrors['bank.accountNumber'])}
                  value={form.accountNumber}
                  onInput={(e) =>
                    updateForm({ accountNumber: (e.currentTarget as HTMLInputElement).value })
                  }
                />
              </Field>
            </>
          )}
          <Checkbox
            id="ev-grp"
            checked={form.groupEnabled}
            onChange={(groupEnabled) => updateForm({ groupEnabled })}
            label="Allow group registration (members)"
          />
          {form.groupEnabled && (
            <Field id="ev-grp-max" label="Max people per group (up to 50)">
              <TextInput
                id="ev-grp-max"
                type="number"
                min={1}
                max={50}
                value={form.groupMaxSize}
                onInput={(e) =>
                  updateForm({ groupMaxSize: (e.currentTarget as HTMLInputElement).value })
                }
              />
            </Field>
          )}
        </>
      )}
    </section>
  );
}