import { CONSENT_TEXT_ADULT, CONSENT_TEXT_GROUP } from '@shared/constants';
import { formatDateTime, formatNaira } from '@shared/format';
import styles from './RegisterScreen.module.css';
import { Button, LinkButton } from '../components/Button';
import { Checkbox, Field, SelectInput, TextInput } from '../components/Field';
import { AppHeader } from '../components/Nav';
import { Banner, DetailSkeleton, ErrorState } from '../components/States';
import { Turnstile } from '../components/Turnstile';
import { AttendeeFields } from './register/AttendeeFields';
import { RegistrationSuccess } from './register/RegistrationSuccess';
import { useRegisterForm } from './register/useRegisterForm';

export default function RegisterScreen({ code }: { code?: string }) {
  const reg = useRegisterForm(code);

  if (reg.loadError) {
    return (
      <div>
        <AppHeader backHref="/" title="Register" />
        <div class="container-form">
          <ErrorState message={reg.loadError} onRetry={() => window.location.reload()} />
        </div>
      </div>
    );
  }

  if (reg.authLoading || !reg.event || !reg.availability || !reg.occDisplay) {
    return (
      <div>
        <AppHeader backHref="/" title="Register" />
        <div class="container-form">
          <DetailSkeleton />
        </div>
      </div>
    );
  }

  const { event, availability, occDisplay } = reg;

  if (reg.result) {
    return (
      <RegistrationSuccess
        event={event}
        occ={occDisplay}
        result={reg.result}
        tickets={reg.submittedTickets}
      />
    );
  }

  const submitLabel =
    event.registration.feeKobo > 0
      ? 'Reserve place'
      : reg.mode === 'group'
        ? `Register group (${reg.attendees.length})`
        : 'Register';

  return (
    <div>
      <AppHeader backHref={`/e/${event.slug}-${event.code}`} title="Register" />
      <div class="container-form stack-4">
        <div class="stack-2">
          <h1>{occDisplay.title}</h1>
          <p class="muted tabular">
            {formatDateTime(occDisplay.startAt, 'Africa/Lagos', !occDisplay.allDay)}
            {availability.placesLeft !== null ? ` · ${availability.placesLeft} places left` : ''}
          </p>
        </div>

        {!availability.isOpen ? (
          <ErrorState message={availability.closedReason || 'Registration is closed.'} />
        ) : reg.requiresMember ? (
          <div class="stack-3">
            <Banner tone="warn" icon="user">
              Sign in as a member to register for this event.
            </Banner>
            <LinkButton href="/sign-in" variant="primary" fullWidth>
              Sign in
            </LinkButton>
          </div>
        ) : reg.requiresLeader ? (
          <Banner tone="warn" icon="shield">
            Only active leaders may register for this event.
          </Banner>
        ) : (
          <form class="stack-4" onSubmit={(e) => void reg.handleSubmit(e)}>
            {reg.profile && event.registration.groupEnabled && (
              <Field id="reg-mode" label="Registering">
                <SelectInput
                  id="reg-mode"
                  value={reg.mode}
                  onChange={(e) =>
                    reg.handleModeChange(
                      (e.currentTarget as HTMLSelectElement).value as 'self' | 'group',
                    )
                  }
                >
                  <option value="self">Myself</option>
                  <option value="group">A group (up to {event.registration.groupMaxSize})</option>
                </SelectInput>
              </Field>
            )}

            {reg.mode === 'guest' && (
              <div class="stack-3">
                <Field
                  id="guest-phone"
                  label="Phone number"
                  hint="At least phone or email is required."
                  error={reg.fieldErrors['phone']}
                >
                  <TextInput
                    id="guest-phone"
                    type="tel"
                    placeholder="0803 123 4567"
                    invalid={Boolean(reg.fieldErrors['phone'])}
                    value={reg.phone}
                    onInput={(e) => reg.setPhone((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Field id="guest-email" label="Email address" error={reg.fieldErrors['email']}>
                  <TextInput
                    id="guest-email"
                    type="email"
                    invalid={Boolean(reg.fieldErrors['email'])}
                    value={reg.email}
                    onInput={(e) => reg.setEmail((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Field id="guest-church" label="Church (optional)">
                  <TextInput
                    id="guest-church"
                    value={reg.churchLabel}
                    onInput={(e) => reg.setChurchLabel((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
              </div>
            )}

            {reg.attendees.map((att, idx) => {
              const prefix = `attendees.${idx}.`;
              const hasError = Object.keys(reg.fieldErrors).some((k) => k.startsWith(prefix));
              return (
                <AttendeeFields
                  key={att.clientId}
                  att={att}
                  idx={idx}
                  mode={reg.mode}
                  totalCount={reg.attendees.length}
                  isLast={idx === reg.attendees.length - 1}
                  fieldErrors={reg.fieldErrors}
                  hasError={hasError}
                  onChange={(patch) => reg.updateAttendee(idx, patch)}
                  onRemove={() => reg.removeAttendee(idx)}
                />
              );
            })}

            {reg.mode === 'group' && reg.attendees.length < event.registration.groupMaxSize && (
              <Button variant="secondary" fullWidth onClick={reg.addAttendee}>
                Add person
                {availability.placesLeft !== null
                  ? ` (${availability.placesLeft} places left)`
                  : ''}
              </Button>
            )}

            {reg.mode === 'group' && (
              <Checkbox
                id="group-consent"
                checked={reg.groupConsent}
                onChange={reg.setGroupConsent}
                error={reg.fieldErrors['groupConsent']}
                label={CONSENT_TEXT_GROUP}
              />
            )}

            <Checkbox
              id="privacy-consent"
              checked={reg.privacyConsent}
              onChange={reg.setPrivacyConsent}
              error={reg.fieldErrors['privacyConsent']}
              label={
                <span>
                  {CONSENT_TEXT_ADULT}{' '}
                  <a href="/privacy" target="_blank" rel="noopener noreferrer">
                    Privacy notice
                  </a>
                </span>
              }
            />

            {!reg.profile && (
              <Turnstile onToken={reg.setTurnstileToken} resetKey={reg.turnstileResetKey} />
            )}

            {reg.submitError && <ErrorState message={reg.submitError} />}

            {event.registration.feeKobo > 0 && (
              <div class={styles.feeSummary} role="status" aria-live="polite">
                <div class={styles.feeRow}>
                  <span>Fee per person</span>
                  <span class="tabular">{formatNaira(event.registration.feeKobo)}</span>
                </div>
                <div class={`${styles.feeRow} ${styles.feeTotal}`}>
                  <span>
                    Total due ({reg.attendees.length}{' '}
                    {reg.attendees.length === 1 ? 'person' : 'people'})
                  </span>
                  <span class="tabular">
                    {formatNaira(event.registration.feeKobo * reg.attendees.length)}
                  </span>
                </div>
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={reg.submitting}
              loadingText="Registering..."
            >
              {submitLabel}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}