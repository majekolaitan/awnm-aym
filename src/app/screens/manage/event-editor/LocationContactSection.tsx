import { NIGERIAN_STATES } from '@shared/constants';
import { Checkbox, Field, SelectInput, TextInput } from '../../../components/Field';
import type { EventFormState, UpdateForm } from './types';

interface Props {
  form: EventFormState;
  updateForm: UpdateForm;
  uploadingFlyer: boolean;
  onFlyerChange: (file: File | undefined) => Promise<void>;
  locationOnly?: boolean;
}

export function LocationContactSection({
  form,
  updateForm,
  uploadingFlyer,
  onFlyerChange,
  locationOnly = false,
}: Props) {
  return (
    <>
      <Checkbox
        id="ev-online"
        checked={form.onlineOnly}
        onChange={(onlineOnly) => updateForm({ onlineOnly })}
        label="Online only"
      />

      {!form.onlineOnly && (
        <div class="stack-3">
          <Field id="ev-venue" label="Venue" required>
            <TextInput
              id="ev-venue"
              maxLength={120}
              value={form.venue}
              onInput={(e) => updateForm({ venue: (e.currentTarget as HTMLInputElement).value })}
            />
          </Field>
          <Field id="ev-street" label="Street address (optional)">
            <TextInput
              id="ev-street"
              maxLength={200}
              value={form.street}
              onInput={(e) => updateForm({ street: (e.currentTarget as HTMLInputElement).value })}
            />
          </Field>
          <Field id="ev-town" label="Town" required>
            <TextInput
              id="ev-town"
              maxLength={60}
              value={form.town}
              onInput={(e) => updateForm({ town: (e.currentTarget as HTMLInputElement).value })}
            />
          </Field>
          <Field id="ev-state" label="State" required>
            <SelectInput
              id="ev-state"
              value={form.state}
              onChange={(e) => updateForm({ state: (e.currentTarget as HTMLSelectElement).value })}
            >
              {NIGERIAN_STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </SelectInput>
          </Field>
        </div>
      )}

      <Field
        id="ev-link"
        label={form.onlineOnly ? 'Online link (https)' : 'Online link (optional https)'}
      >
        <TextInput
          id="ev-link"
          type="url"
          placeholder="https://..."
          value={form.onlineLink}
          onInput={(e) => updateForm({ onlineLink: (e.currentTarget as HTMLInputElement).value })}
        />
      </Field>

      {!locationOnly && (
        <>
          <Field id="ev-cname" label="Contact name" required>
            <TextInput
              id="ev-cname"
              required
              value={form.contactName}
              onInput={(e) =>
                updateForm({ contactName: (e.currentTarget as HTMLInputElement).value })
              }
            />
          </Field>
          <Field id="ev-cphone" label="Contact phone" required>
            <TextInput
              id="ev-cphone"
              type="tel"
              required
              value={form.contactPhone}
              onInput={(e) =>
                updateForm({ contactPhone: (e.currentTarget as HTMLInputElement).value })
              }
            />
          </Field>

          <Field
            id="ev-flyer"
            label="Flyer (optional)"
            hint="Converted to JPEG, max 1200 px and 200 KB."
          >
            <input
              id="ev-flyer"
              type="file"
              accept="image/*"
              disabled={uploadingFlyer}
              onChange={(e) =>
                void onFlyerChange((e.currentTarget as HTMLInputElement).files?.[0])
              }
            />
            {form.flyerKey && <span class="muted">Flyer ready</span>}
          </Field>
        </>
      )}
    </>
  );
}
