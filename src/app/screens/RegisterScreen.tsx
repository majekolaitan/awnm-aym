import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  AGE_GROUP_LABELS,
  CONSENT_TEXT_ADULT,
  CONSENT_TEXT_GROUP,
  CONSENT_TEXT_GUARDIAN,
} from '@shared/constants';
import { formatDateTime, formatWhatsAppUrl } from '@shared/format';
import { isAnyLeader } from '@shared/permissions';
import { expand } from '@shared/recurrence';
import type {
  AgeGroup,
  AvailabilityInfo,
  BankAccount,
  EventOccurrence,
  Gender,
  PublicEvent,
  RegistrationStatus,
  TicketSummary,
} from '@shared/types';
import { useApp } from '../context';
import { ApiError, apiRequest, createIdempotencyKey } from '../lib/api';
import { deleteDraft, getDraft, saveDraft, saveTickets } from '../lib/idb';
import { markUserRegistered } from '../lib/install';
import { Button } from '../components/Button';
import { Checkbox, Field, SelectInput, TextInput } from '../components/Field';
import { AppHeader } from '../components/Nav';
import { PaymentPanel } from '../components/PaymentPanel';
import { Banner, DetailSkeleton, ErrorState } from '../components/States';
import { TicketCard } from '../components/TicketCard';
import { Turnstile } from '../components/Turnstile';
import styles from './RegisterScreen.module.css';

interface AttendeeDraft {
  name: string;
  gender: Gender;
  ageGroup: AgeGroup;
  under18: boolean;
  phone: string;
  guardianName: string;
  guardianPhone: string;
  guardianConsent: boolean;
}

function emptyAttendee(prefill?: Partial<AttendeeDraft>): AttendeeDraft {
  return {
    name: prefill?.name ?? '',
    gender: prefill?.gender ?? 'male',
    ageGroup: prefill?.ageGroup ?? 'young_adult',
    under18: prefill?.under18 ?? false,
    phone: prefill?.phone ?? '',
    guardianName: prefill?.guardianName ?? '',
    guardianPhone: prefill?.guardianPhone ?? '',
    guardianConsent: prefill?.guardianConsent ?? false,
  };
}

function needsUnder18Ask(ageGroup: AgeGroup): boolean {
  return ageGroup === 'ambassador' || ageGroup === 'other';
}

function isEffectiveUnder18(a: AttendeeDraft): boolean {
  if (a.ageGroup === 'adventurer' || a.ageGroup === 'pathfinder') return true;
  if (a.ageGroup === 'young_adult') return false;
  return a.under18;
}

interface RegResult {
  submissionId: string;
  paymentRef: string;
  status: RegistrationStatus;
  totalDueKobo: number;
  holdExpiresAt: number | null;
  manageToken: string;
  proofToken: string;
  bank: BankAccount | null;
  tickets: Array<{ attendeeId: string; number: string; name: string; viewToken: string }>;
}

export default function RegisterScreen({ code }: { code?: string }) {
  const { profile, units, showToast } = useApp();
  const { occParam, eventIdParam } = useMemo(() => {
    const p = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    return { occParam: p.get('occ') || 'single', eventIdParam: p.get('eventId') || '' };
  }, []);

  const draftKey = `reg_${code ?? ''}_${occParam}`;

  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [availability, setAvailability] = useState<AvailabilityInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<'self' | 'guest' | 'group'>(profile ? 'self' : 'guest');
  const [email, setEmail] = useState(profile?.email ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [churchLabel, setChurchLabel] = useState('');
  const [attendees, setAttendees] = useState<AttendeeDraft[]>([
    emptyAttendee(profile ? { name: profile.fullName, phone: profile.phone } : undefined),
  ]);
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [groupConsent, setGroupConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [idemKey, setIdemKey] = useState(() => createIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<RegResult | null>(null);

  const selectedOccurrence: EventOccurrence | null = useMemo(() => {
    if (!event) return null;
    if (!event.recurrence) {
      const list = expand(event, event.exceptions, event.startAt - 86400000, event.endAt + 86400000);
      return list[0] ?? null;
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})T/.exec(occParam);
    if (m) {
      const approx = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0);
      const list = expand(event, event.exceptions, approx - 2 * 86400000, approx + 3 * 86400000);
      const hit = list.find((o) => o.occurrenceKey === occParam);
      if (hit) return hit;
    }
    const list = expand(event, event.exceptions, Date.now() - 86400000, Date.now() + 185 * 86400000);
    return list[0] ?? null;
  }, [event, occParam]);

  // Load event + availability
  useEffect(() => {
    if (!code) return;
    void (async () => {
      try {
        const qs = new URLSearchParams({ occ: occParam });
        if (eventIdParam) qs.set('eventId', eventIdParam);
        const res = await apiRequest<{ event: PublicEvent; availability: AvailabilityInfo }>(
          `/api/events/${encodeURIComponent(code)}?${qs.toString()}`,
        );
        setEvent(res.event);
        setAvailability(res.availability);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Could not load event.');
      }
    })();
  }, [code, occParam, eventIdParam]);

  // Restore unsent draft from IndexedDB (poor-network resilience)
  useEffect(() => {
    void (async () => {
      const saved = await getDraft<{
        mode: 'self' | 'guest' | 'group';
        email: string;
        phone: string;
        churchLabel: string;
        attendees: AttendeeDraft[];
        idemKey: string;
      }>(draftKey);
      if (saved && saved.attendees.length > 0) {
        setMode(profile ? saved.mode : 'guest');
        setEmail(saved.email || profile?.email || '');
        setPhone(saved.phone || profile?.phone || '');
        setChurchLabel(saved.churchLabel || '');
        setAttendees(saved.attendees);
        if (saved.idemKey) setIdemKey(saved.idemKey);
      } else if (profile) {
        setMode('self');
        setEmail(profile.email);
        setPhone(profile.phone);
        const ch = units.find((u) => u.id === profile.churchId);
        setChurchLabel(ch?.name || profile.churchOther || '');
        setAttendees([emptyAttendee({ name: profile.fullName, phone: profile.phone })]);
      }
    })();
  }, [draftKey, profile, units]);

  // Persist unsent draft on change
  useEffect(() => {
    if (result) return;
    void saveDraft(draftKey, { mode, email, phone, churchLabel, attendees, idemKey });
  }, [draftKey, mode, email, phone, churchLabel, attendees, idemKey, result]);

  const updateAttendee = (idx: number, patch: Partial<AttendeeDraft>) => {
    setAttendees((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    if (!event || !code) return;
    setSubmitError(null);
    setFieldErrors({});
    setSubmitting(true);

    try {
      const payload = {
        occurrenceKey: event.recurrence ? occParam : 'single',
        mode,
        email,
        phone,
        churchLabel,
        attendees: attendees.map((a) => ({
          ...a,
          under18: mode === 'self' ? false : isEffectiveUnder18(a),
        })),
        privacyConsent: privacyConsent as true,
        groupConsent: mode === 'group' ? groupConsent : undefined,
        turnstileToken: !profile ? turnstileToken : undefined,
      };

      const res = await apiRequest<RegResult>(
        `/api/events/${encodeURIComponent(code)}/registrations`,
        {
          method: 'POST',
          idempotencyKey: idemKey,
          body: JSON.stringify(payload),
        },
      );

      setResult(res);
      markUserRegistered();
      await deleteDraft(draftKey);
      setIdemKey(createIdempotencyKey());

      const unitName = units.find((u) => u.id === event.unitId)?.name ?? '';
      const occTitle = selectedOccurrence?.title ?? event.title;
      const occStart = selectedOccurrence?.startAt ?? event.startAt;
      const occEnd = selectedOccurrence?.endAt ?? event.endAt;
      const occAllDay = selectedOccurrence?.allDay ?? event.allDay;
      const occVenue = (selectedOccurrence?.onlineOnly ?? event.onlineOnly)
        ? 'Online'
        : (selectedOccurrence?.venue ?? event.venue);
      const occTown = selectedOccurrence?.town ?? event.town;

      const savedList: TicketSummary[] = res.tickets.map((t, idx) => {
        const draftAtt = attendees[idx];
        return {
          submissionId: res.submissionId,
          attendeeId: t.attendeeId,
          number: t.number,
          paymentRef: res.paymentRef,
          isGroup: mode === 'group',
          eventId: event.id,
          familyId: event.familyId,
          code: event.code,
          slug: event.slug,
          eventTitle: occTitle,
          eventStatus: event.status,
          occurrenceKey: event.recurrence ? occParam : 'single',
          startAt: occStart,
          endAt: occEnd,
          allDay: occAllDay,
          venue: occVenue,
          town: occTown,
          unitName,
          attendeeName: t.name,
          gender: draftAtt?.gender ?? 'male',
          ageGroup: draftAtt?.ageGroup ?? 'young_adult',
          status: res.status,
          attendeeCancelledAt: null,
          feeKobo: event.registration.feeKobo,
          totalDueKobo: res.totalDueKobo,
          holdExpiresAt: res.holdExpiresAt,
          viewToken: t.viewToken,
          manageToken: res.manageToken,
          proofToken: res.proofToken,
          isGuest: mode === 'guest',
          lastCheckedAt: Date.now(),
        };
      });
      await saveTickets(savedList);
      showToast(res.status === 'confirmed' ? 'Registration confirmed.' : 'Registration saved.');
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        setFieldErrors(err.fields);
        const firstKey = Object.keys(err.fields)[0];
        if (firstKey) {
          const el =
            document.getElementById(firstKey) ||
            document.querySelector<HTMLElement>('[aria-invalid="true"]');
          el?.focus();
        }
      }
      setSubmitError(err instanceof Error ? err.message : 'Could not submit registration.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadError) {
    return (
      <div>
        <AppHeader backHref="/" title="Register" />
        <div class="container-form">
          <ErrorState message={loadError} onRetry={() => window.location.reload()} />
        </div>
      </div>
    );
  }

  if (!event || !availability) {
    return (
      <div>
        <AppHeader backHref="/" title="Register" />
        <div class="container-form">
          <DetailSkeleton />
        </div>
      </div>
    );
  }

  const unitName = units.find((u) => u.id === event.unitId)?.name ?? '';
  const occTitle = selectedOccurrence?.title ?? event.title;
  const occStart = selectedOccurrence?.startAt ?? event.startAt;
  const occEnd = selectedOccurrence?.endAt ?? event.endAt;
  const occAllDay = selectedOccurrence?.allDay ?? event.allDay;
  const occVenue = (selectedOccurrence?.onlineOnly ?? event.onlineOnly)
    ? 'Online'
    : (selectedOccurrence?.venue ?? event.venue);
  const occTown = selectedOccurrence?.town ?? event.town;

  if (result) {
    const privateUrl = `${window.location.origin}/m/${result.manageToken}`;
    return (
      <div>
        <AppHeader backHref={`/e/${event.slug}-${event.code}`} title="Registration saved" />
        <div class="container-reading stack-4">
          <Banner tone="info" icon="checkCircle">
            {result.status === 'confirmed'
              ? 'You are registered and confirmed. Your ticket is saved on this device.'
              : 'Your place is held. Transfer the fee and upload proof below.'}
          </Banner>

          {result.status === 'pending_payment' && (
            <PaymentPanel
              amountKobo={result.totalDueKobo}
              bank={result.bank}
              paymentRef={result.paymentRef}
              holdExpiresAt={result.holdExpiresAt}
            />
          )}

          <div class="stack-3">
            <a href={`/m/${result.manageToken}`}>
              <Button variant="primary" fullWidth>
                {result.status === 'pending_payment' ? 'Upload payment proof' : 'Manage registration'}
              </Button>
            </a>
            <a
              href={formatWhatsAppUrl(
                '',
                `My ticket link for ${occTitle} (${result.paymentRef}): ${privateUrl}`,
              )}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button variant="secondary" fullWidth>
                Save private link to WhatsApp
              </Button>
            </a>
          </div>

          <p class="muted">
            Tip: Tap <strong>Save as image</strong> on each ticket so you can open it without internet.
          </p>

          {result.tickets.map((t, idx) => {
            const draftAtt = attendees[idx];
            return (
              <TicketCard
                key={t.attendeeId}
                ticket={{
                  submissionId: result.submissionId,
                  attendeeId: t.attendeeId,
                  number: t.number,
                  paymentRef: result.paymentRef,
                  isGroup: mode === 'group',
                  eventId: event.id,
                  familyId: event.familyId,
                  code: event.code,
                  slug: event.slug,
                  eventTitle: occTitle,
                  eventStatus: event.status,
                  occurrenceKey: event.recurrence ? occParam : 'single',
                  startAt: occStart,
                  endAt: occEnd,
                  allDay: occAllDay,
                  venue: occVenue,
                  town: occTown,
                  unitName,
                  attendeeName: t.name,
                  gender: draftAtt?.gender ?? 'male',
                  ageGroup: draftAtt?.ageGroup ?? 'young_adult',
                  status: result.status,
                  attendeeCancelledAt: null,
                  feeKobo: event.registration.feeKobo,
                  totalDueKobo: result.totalDueKobo,
                  holdExpiresAt: result.holdExpiresAt,
                  viewToken: t.viewToken,
                  manageToken: result.manageToken,
                  lastCheckedAt: Date.now(),
                }}
              />
            );
          })}
        </div>
      </div>
    );
  }

  const requiresMember = event.registration.eligibility === 'members' && !profile;
  const requiresLeader =
    event.registration.eligibility === 'leaders' &&
    (!profile || !isAnyLeader(profile.assignments, profile.isSuperAdmin));

  return (
    <div>
      <AppHeader backHref={`/e/${event.slug}-${event.code}`} title="Register" />
      <div class="container-form stack-4">
        <div class="stack-2">
          <h1>{occTitle}</h1>
          <p class="muted tabular">
            {formatDateTime(occStart, 'Africa/Lagos', !occAllDay)}
            {availability.placesLeft !== null ? ` · ${availability.placesLeft} places left` : ''}
          </p>
        </div>

        {!availability.isOpen ? (
          <ErrorState message={availability.closedReason || 'Registration is closed.'} />
        ) : requiresMember ? (
          <div class="stack-3">
            <Banner tone="warn" icon="user">
              Sign in as a member to register for this event.
            </Banner>
            <a href="/sign-in">
              <Button variant="primary" fullWidth>
                Sign in
              </Button>
            </a>
          </div>
        ) : requiresLeader ? (
          <Banner tone="warn" icon="shield">
            Only active leaders may register for this event.
          </Banner>
        ) : (
          <form class="stack-4" onSubmit={(e) => void handleSubmit(e)}>
            {profile && event.registration.groupEnabled && (
              <Field id="reg-mode" label="Registering">
                <SelectInput
                  id="reg-mode"
                  value={mode}
                  onChange={(e) => {
                    const m = (e.currentTarget as HTMLSelectElement).value as 'self' | 'group';
                    setMode(m);
                    if (m === 'self') {
                      setAttendees([emptyAttendee({ name: profile.fullName, phone: profile.phone })]);
                    }
                  }}
                >
                  <option value="self">Myself</option>
                  <option value="group">A group (up to {event.registration.groupMaxSize})</option>
                </SelectInput>
              </Field>
            )}

            {mode === 'guest' && (
              <div class="stack-3">
                <Field
                  id="guest-phone"
                  label="Phone number"
                  hint="At least phone or email is required."
                  error={fieldErrors['phone']}
                >
                  <TextInput
                    id="guest-phone"
                    type="tel"
                    placeholder="0803 123 4567"
                    invalid={Boolean(fieldErrors['phone'])}
                    value={phone}
                    onInput={(e) => setPhone((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Field id="guest-email" label="Email address" error={fieldErrors['email']}>
                  <TextInput
                    id="guest-email"
                    type="email"
                    invalid={Boolean(fieldErrors['email'])}
                    value={email}
                    onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Field id="guest-church" label="Church (optional)">
                  <TextInput
                    id="guest-church"
                    value={churchLabel}
                    onInput={(e) => setChurchLabel((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
              </div>
            )}

            {attendees.map((att, idx) => {
              const showAsk = mode !== 'self' && needsUnder18Ask(att.ageGroup);
              const u18 = mode !== 'self' && isEffectiveUnder18(att);
              const attFields = (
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
                      onInput={(e) =>
                        updateAttendee(idx, { name: (e.currentTarget as HTMLInputElement).value })
                      }
                    />
                  </Field>

                  <Field id={`att-gender-${idx}`} label="Gender" required>
                    <SelectInput
                      id={`att-gender-${idx}`}
                      value={att.gender}
                      onChange={(e) =>
                        updateAttendee(idx, {
                          gender: (e.currentTarget as HTMLSelectElement).value as Gender,
                        })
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
                        updateAttendee(idx, {
                          ageGroup: (e.currentTarget as HTMLSelectElement).value as AgeGroup,
                        })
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
                      onChange={(c) => updateAttendee(idx, { under18: c })}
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
                        onInput={(e) =>
                          updateAttendee(idx, { phone: (e.currentTarget as HTMLInputElement).value })
                        }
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
                            updateAttendee(idx, {
                              guardianName: (e.currentTarget as HTMLInputElement).value,
                            })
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
                            updateAttendee(idx, {
                              guardianPhone: (e.currentTarget as HTMLInputElement).value,
                            })
                          }
                        />
                      </Field>
                      <Checkbox
                        id={`g-consent-${idx}`}
                        checked={att.guardianConsent}
                        onChange={(c) => updateAttendee(idx, { guardianConsent: c })}
                        label={CONSENT_TEXT_GUARDIAN}
                        error={fieldErrors[`attendees.${idx}.guardianConsent`]}
                      />
                    </div>
                  )}

                  {mode === 'group' && attendees.length > 1 && (
                    <Button
                      variant="danger"
                      compact
                      onClick={() => setAttendees((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Remove person
                    </Button>
                  )}
                </div>
              );

              if (mode === 'group') {
                return (
                  <details
                    key={idx}
                    open={idx === attendees.length - 1 || !att.name.trim()}
                    class={styles.attendeeCard}
                  >
                    <summary class={styles.attendeeSummary}>
                      {idx + 1}. {att.name || 'Attendee'}
                    </summary>
                    <div class={styles.attendeeBody}>{attFields}</div>
                  </details>
                );
              }

              return (
                <fieldset key={idx} class={`stack-3 ${styles.attendeeFieldset}`}>
                  <legend class={styles.attendeeLegend}>Your details</legend>
                  {attFields}
                </fieldset>
              );
            })}

            {mode === 'group' && attendees.length < event.registration.groupMaxSize && (
              <Button
                variant="secondary"
                fullWidth
                onClick={() => setAttendees((prev) => [...prev, emptyAttendee()])}
              >
                Add person
                {availability.placesLeft !== null
                  ? ` (${availability.placesLeft} places left)`
                  : ''}
              </Button>
            )}

            {mode === 'group' && (
              <Checkbox
                id="group-consent"
                checked={groupConsent}
                onChange={setGroupConsent}
                label={CONSENT_TEXT_GROUP}
              />
            )}

            <Checkbox
              id="privacy-consent"
              checked={privacyConsent}
              onChange={setPrivacyConsent}
              label={
                <span>
                  {CONSENT_TEXT_ADULT}{' '}
                  <a href="/privacy" target="_blank" rel="noopener noreferrer">
                    Privacy notice
                  </a>
                </span>
              }
            />

            {!profile && <Turnstile onToken={setTurnstileToken} />}

            {submitError && <ErrorState message={submitError} />}

            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={submitting}
              loadingText="Registering..."
            >
              {event.registration.feeKobo > 0
                ? 'Reserve place'
                : mode === 'group'
                  ? `Register group (${attendees.length})`
                  : 'Register'}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
