import { REMINDER_OPTIONS } from '@shared/constants';
import { Button } from '../../components/Button';
import { ClashPanel } from '../../components/ClashPanel';
import { Checkbox, Field, SelectInput, TextArea, TextInput } from '../../components/Field';
import { AppHeader } from '../../components/Nav';
import { Banner, DetailSkeleton, ErrorState } from '../../components/States';
import { EventActionDialogs } from './event-editor/EventActionDialogs';
import { LocationContactSection } from './event-editor/LocationContactSection';
import { RecurrenceSection } from './event-editor/RecurrenceSection';
import { RegistrationSection } from './event-editor/RegistrationSection';
import { SeriesScopeSection } from './event-editor/SeriesScopeSection';
import { ONE_OFF_TIMEZONES, toDateInputValue } from './event-editor/types';
import { useEventEditor } from './event-editor/useEventEditor';
import styles from './EventEditorScreen.module.css';

export default function EventEditorScreen({ id }: { id?: string }) {
  const ed = useEventEditor(id);
  const { form, updateForm } = ed;

  const isSingleOccEdit =
    !ed.isNew &&
    ed.status === 'published' &&
    ed.originalIsSeries &&
    ed.seriesScope === 'single';

  const handleAllDayChange = (allDay: boolean) => {
    const startDate = toDateInputValue(form.startInput);
    const endDate = toDateInputValue(form.endInput);
    if (allDay) {
      updateForm({
        allDay: true,
        startInput: startDate,
        endInput: endDate,
      });
    } else {
      updateForm({
        allDay: false,
        startInput: startDate ? `${startDate}T09:00` : '',
        endInput: endDate ? `${endDate}T11:00` : '',
      });
    }
  };

  const primaryLabel =
    ed.isNew || ed.status === 'draft'
      ? 'Publish event'
      : ed.originalIsSeries && ed.seriesScope === 'single'
        ? 'Save this occurrence'
        : ed.originalIsSeries && ed.seriesScope === 'following'
          ? 'Save this & following'
          : 'Save changes';

  return (
    <div>
      <AppHeader backHref="/manage" title={ed.isNew ? 'New event' : 'Edit event'} headingLevel="h1" />
      <div class="container-form stack-4">
        {ed.loading ? (
          <DetailSkeleton />
        ) : (
          <>
            {ed.error && (
              <div ref={ed.errorRef} tabIndex={-1}>
                <ErrorState message={ed.error} />
              </div>
            )}

            {ed.isPastPublished && (
              <Banner tone="neutral" icon="clock">
                This event has ended and is read-only.
              </Banner>
            )}

            {ed.isReadOnlyAdminView && (
              <Banner tone="info" icon="shield">
                Mission admin view: you can hide or restore this event, but only this unit&apos;s
                leaders can edit or cancel it.
              </Banner>
            )}

            {!ed.isNew && !ed.isReadOnly && ed.status === 'published' && ed.originalIsSeries && (
              <SeriesScopeSection
                seriesScope={ed.seriesScope}
                targetOccKey={ed.targetOccKey}
                upcomingOccurrences={ed.upcomingOccurrences}
                onScopeChange={ed.handleScopeChange}
                onTargetOccChange={ed.handleTargetOccChange}
                onRequestCancelOccurrence={() => ed.dialogs.setOccCancelOpen(true)}
              />
            )}

            {isSingleOccEdit && (
              <Banner tone="info" icon="calendar">
                Editing one date only: you can change title, description, date/time, and venue or
                online link. Switch to Whole series or This and following to change category,
                repeat pattern, flyer, contact, reminders, or registration.
              </Banner>
            )}

            {ed.clashSummary && (
              <ClashPanel
                panelRef={ed.clashRef}
                summary={ed.clashSummary}
                publishing={ed.saving}
                onChangeDate={ed.handleChangeDate}
                onPublishAnyway={() => void ed.submitSave('published', true)}
              />
            )}

            <fieldset disabled={ed.isReadOnly} class={styles.readOnlyFieldset}>
              <section class={styles.sectionCard}>
                <h2>Basics</h2>
              <Field id="ev-unit" label="Publishing as" required>
                <SelectInput
                  id="ev-unit"
                  value={form.unitId}
                  disabled={!ed.isNew}
                  onChange={(e) => ed.handleUnitChange((e.currentTarget as HTMLSelectElement).value)}
                >
                  {ed.unitOptions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </SelectInput>
              </Field>

              <Field id="ev-title" label="Title" required error={ed.fieldErrors['title']}>
                <TextInput
                  id="ev-title"
                  required
                  minLength={3}
                  maxLength={100}
                  invalid={Boolean(ed.fieldErrors['title'])}
                  value={form.title}
                  onInput={(e) => updateForm({ title: (e.currentTarget as HTMLInputElement).value })}
                />
              </Field>
            </section>

            {!isSingleOccEdit && (
              <Field id="ev-cat" label="Category" required>
                <SelectInput
                  id="ev-cat"
                  value={form.categoryId}
                  onChange={(e) =>
                    updateForm({ categoryId: (e.currentTarget as HTMLSelectElement).value })
                  }
                >
                  {ed.categories
                    .filter((c) => c.active || c.id === form.categoryId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </SelectInput>
              </Field>
            )}

            <Field id="ev-desc" label="Description">
              <TextArea
                id="ev-desc"
                maxLength={5000}
                value={form.description}
                onInput={(e) =>
                  updateForm({ description: (e.currentTarget as HTMLTextAreaElement).value })
                }
              />
            </Field>

            <section class={styles.sectionCard}>
              <h2>Schedule</h2>
              <Checkbox
                id="ev-allday"
                checked={form.allDay}
                onChange={handleAllDayChange}
                label="All-day event"
              />

              <Field
                id="ev-start"
                label={form.allDay ? 'Start date (Africa/Lagos)' : 'Start (Africa/Lagos)'}
                required
                error={ed.fieldErrors['startAt']}
              >
                <TextInput
                  id="ev-start"
                  type={form.allDay ? 'date' : 'datetime-local'}
                  invalid={Boolean(ed.fieldErrors['startAt'])}
                  value={form.allDay ? toDateInputValue(form.startInput) : form.startInput}
                  onInput={(e) =>
                    updateForm({ startInput: (e.currentTarget as HTMLInputElement).value })
                  }
                />
              </Field>

              <Field
                id="ev-end"
                label={form.allDay ? 'End date (Africa/Lagos)' : 'End (Africa/Lagos)'}
                required
                error={ed.fieldErrors['endAt']}
              >
                <TextInput
                  id="ev-end"
                  type={form.allDay ? 'date' : 'datetime-local'}
                  invalid={Boolean(ed.fieldErrors['endAt'])}
                  value={form.allDay ? toDateInputValue(form.endInput) : form.endInput}
                  onInput={(e) =>
                    updateForm({ endInput: (e.currentTarget as HTMLInputElement).value })
                  }
                />
              </Field>
            </section>

            {!form.repeats && (
              <Field
                id="ev-tz"
                label="Event time zone"
                hint="For one-off events outside Nigeria, both times are shown."
              >
                <SelectInput
                  id="ev-tz"
                  value={form.timezone}
                  onChange={(e) =>
                    updateForm({ timezone: (e.currentTarget as HTMLSelectElement).value })
                  }
                >
                  {ONE_OFF_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </SelectInput>
              </Field>
            )}

            {!isSingleOccEdit && (ed.isNew || ed.status === 'draft' || ed.originalIsSeries) && (
              <RecurrenceSection
                form={form}
                updateForm={updateForm}
                disableRepeatToggle={!ed.isNew && ed.status === 'published'}
              />
            )}

            <section class={styles.sectionCard}>
              <h2>Location & Contact</h2>
              <LocationContactSection
                form={form}
                updateForm={updateForm}
                fieldErrors={ed.fieldErrors}
                uploadingFlyer={ed.uploadingFlyer}
                onFlyerChange={ed.handleFlyerChange}
                locationOnly={isSingleOccEdit}
              />
            </section>

            {!isSingleOccEdit && (
              <section class={styles.sectionCard}>
                <h2>Reminders &amp; Registration</h2>
                <section class="stack-2">
                  <h3>Reminders</h3>
                  {REMINDER_OPTIONS.map((opt) => (
                    <Checkbox
                      key={opt.value}
                      id={`rem-${opt.value}`}
                      checked={form.reminders.includes(opt.value)}
                      onChange={(checked) =>
                        updateForm({
                          reminders: checked
                            ? Array.from(new Set([...form.reminders, opt.value]))
                            : form.reminders.filter((x) => x !== opt.value),
                        })
                      }
                      label={opt.label}
                    />
                  ))}
                  {ed.isNew && (
                    <Checkbox
                      id="ev-notify"
                      checked={form.notifyMembers}
                      onChange={(notifyMembers) => updateForm({ notifyMembers })}
                      label="Notify members when first published"
                    />
                  )}
                </section>

                <RegistrationSection
                  form={form}
                  updateForm={updateForm}
                  fieldErrors={ed.fieldErrors}
                />
              </section>
            )}
            </fieldset>

            <div class="stack-2">
              {!ed.isReadOnly && (
                <Button
                  variant="primary"
                  fullWidth
                  loading={ed.saving && ed.savingTarget === 'published'}
                  loadingText={ed.isNew || ed.status === 'draft' ? 'Publishing...' : 'Saving...'}
                  onClick={() => void ed.submitSave('published', false)}
                >
                  {primaryLabel}
                </Button>
              )}
              {!ed.isReadOnly && (ed.isNew || ed.status === 'draft') && (
                <Button
                  variant="secondary"
                  fullWidth
                  loading={ed.saving && ed.savingTarget === 'draft'}
                  disabled={ed.saving}
                  loadingText="Saving draft..."
                  onClick={() => void ed.submitSave('draft', true)}
                >
                  Save draft
                </Button>
              )}
              {!ed.isReadOnly && !ed.isNew && ed.status === 'draft' && (
                <Button
                  variant="danger"
                  fullWidth
                  onClick={() => ed.dialogs.setDeleteOpen(true)}
                >
                  Delete draft
                </Button>
              )}
              {!ed.isReadOnly && !ed.isNew && ed.status === 'published' && (
                <Button
                  variant="danger"
                  fullWidth
                  onClick={() => ed.dialogs.setCancelOpen(true)}
                >
                  Cancel event
                </Button>
              )}
              {!ed.isNew && ed.admin && (
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={() => ed.dialogs.setHideOpen(true)}
                >
                  {ed.status === 'hidden' ? 'Unhide event' : 'Hide event (admin)'}
                </Button>
              )}
            </div>

            {ed.status === 'hidden' && (
              <Banner tone="warn" icon="eyeOff">
                This event is currently hidden. Registration, reminders and payment holds are paused.
              </Banner>
            )}

            <EventActionDialogs
              status={ed.status}
              targetOccKey={ed.targetOccKey}
              {...ed.dialogs}
            />
          </>
        )}
      </div>
    </div>
  );
}