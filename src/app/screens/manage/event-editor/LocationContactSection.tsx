import { NIGERIAN_STATES } from '@shared/constants';
import { Checkbox, Field, SelectInput, TextInput } from '../../../components/Field';
import { FilePicker } from '../../../components/FilePicker';
import type { EventFormState, UpdateForm } from './types';

interface Props {
  form: EventFormState;
  updateForm: UpdateForm;
  fieldErrors: Record<string, string>;
  uploadingFlyer: boolean;
  onFlyerChange: (file: File | undefined) => Promise<void>;
  locationOnly?: boolean;
}

export function LocationContactSection({
  form,
  updateForm,
  fieldErrors,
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
          <Field id="ev-venue" label="Venue" required error={fieldErrors['venue']}>
            <TextInput
              id="ev-venue"
              maxLength={120}
              invalid={Boolean(fieldErrors['venue'])}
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
          <Field id="ev-town" label="Town" required error={fieldErrors['town']}>
            <TextInput
              id="ev-town"
              maxLength={60}
              invalid={Boolean(fieldErrors['town'])}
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
        error={fieldErrors['onlineLink']}
      >
        <TextInput
          id="ev-link"
          type="url"
          placeholder="https://..."
          invalid={Boolean(fieldErrors['onlineLink'])}
          value={form.onlineLink}
          onInput={(e) => updateForm({ onlineLink: (e.currentTarget as HTMLInputElement).value })}
        />
      </Field>

      {!locationOnly && (
        <>
          <Field id="ev-cname" label="Contact name" required error={fieldErrors['contactName']}>
            <TextInput
              id="ev-cname"
              required
              invalid={Boolean(fieldErrors['contactName'])}
              value={form.contactName}
              onInput={(e) =>
                updateForm({ contactName: (e.currentTarget as HTMLInputElement).value })
              }
            />
          </Field>
          <Field id="ev-cphone" label="Contact phone" required error={fieldErrors['contactPhone']}>
            <TextInput
              id="ev-cphone"
              type="tel"
              required
              invalid={Boolean(fieldErrors['contactPhone'])}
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
            error={fieldErrors['flyerKey']}
          >
            <FilePicker
              id="ev-flyer"
              accept="image/*"
              label={uploadingFlyer ? 'Uploading flyer...' : form.flyerKey ? 'Replace flyer' : 'Choose flyer image'}
              disabled={uploadingFlyer}
              selectedFileName={form.flyerKey ? 'Flyer attached' : null}
              previewUrl={
                form.flyerKey ? `/api/files/${encodeURIComponent(form.flyerKey)}` : null
              }
              onSelect={(file) => void onFlyerChange(file)}
              onClear={form.flyerKey ? () => updateForm({ flyerKey: null }) : undefined}
            />
          </Field>
        </>
      )}
    </>
  );
}
