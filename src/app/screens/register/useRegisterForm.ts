import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isAnyLeader } from '@shared/permissions';
import type { AvailabilityInfo, PublicEvent, TicketSummary } from '@shared/types';
import { useApp } from '../../context';
import { ApiError, apiRequest, createIdempotencyKey } from '../../lib/api';
import { deleteDraft, getDraft, saveDraft, saveTickets } from '../../lib/idb';
import { markUserRegistered } from '../../lib/install';
import {
  buildTicketSummaries,
  emptyAttendee,
  getOccurrenceDisplay,
  isEffectiveUnder18,
  makeAttendeeClientId,
  resolveSelectedOccurrence,
  type AttendeeDraft,
  type RegistrationMode,
  type RegResult,
} from './types';

interface SavedRegDraft {
  mode: RegistrationMode;
  email: string;
  phone: string;
  churchLabel: string;
  attendees: AttendeeDraft[];
  idemKey: string;
}

export function useRegisterForm(code?: string) {
  const { profile, authLoading, units, showToast } = useApp();
  const [reloadTick, setReloadTick] = useState(0);

  const retryLoad = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  const { occParam, eventIdParam } = useMemo(() => {
    const p = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    return { occParam: p.get('occ') || 'single', eventIdParam: p.get('eventId') || '' };
  }, []);

  const draftKey = `reg_${code ?? ''}_${occParam}`;

  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [availability, setAvailability] = useState<AvailabilityInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<RegistrationMode>(profile ? 'self' : 'guest');
  const [email, setEmail] = useState(profile?.email ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [churchLabel, setChurchLabel] = useState('');
  const [attendees, setAttendees] = useState<AttendeeDraft[]>([
    emptyAttendee(profile ? { name: profile.fullName, phone: profile.phone } : undefined),
  ]);
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [groupConsent, setGroupConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [idemKey, setIdemKey] = useState(() => createIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<RegResult | null>(null);
  const [submittedTickets, setSubmittedTickets] = useState<TicketSummary[]>([]);
  const [draftRestored, setDraftRestored] = useState(false);
  const restoredForKeyRef = useRef<string | null>(null);

  const selectedOccurrence = useMemo(
    () => resolveSelectedOccurrence(event, occParam),
    [event, occParam],
  );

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
  }, [code, occParam, eventIdParam, reloadTick]);

  // Restore unsent draft from IndexedDB only after auth finishes (poor-network resilience)
  useEffect(() => {
    if (authLoading) return;
    const restoreKey = `${draftKey}:${profile?.userId ?? 'guest'}`;
    if (restoredForKeyRef.current === restoreKey) return;

    let cancelled = false;
    setDraftRestored(false);

    void (async () => {
      const saved = await getDraft<SavedRegDraft>(draftKey);
      if (cancelled) return;

      const canRestoreDraft = Boolean(
        saved && saved.attendees.length > 0 && (!profile || saved.mode !== 'guest'),
      );

      if (canRestoreDraft && saved) {
        setMode(profile ? (saved.mode === 'group' ? 'group' : 'self') : 'guest');
        setEmail(profile ? profile.email : saved.email || '');
        setPhone(saved.phone || profile?.phone || '');
        setChurchLabel(saved.churchLabel || '');
        setAttendees(
          saved.attendees.map((a) => ({
            ...a,
            clientId: a.clientId || makeAttendeeClientId(),
          })),
        );
        if (saved.idemKey) setIdemKey(saved.idemKey);
      } else if (profile) {
        setMode('self');
        setEmail(profile.email);
        setPhone(profile.phone);
        const ch = units.find((u) => u.id === profile.churchId);
        setChurchLabel(ch?.name || profile.churchOther || '');
        setAttendees([emptyAttendee({ name: profile.fullName, phone: profile.phone })]);
      } else {
        setMode('guest');
      }

      restoredForKeyRef.current = restoreKey;
      setDraftRestored(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, draftKey, profile?.userId]);

  // Persist unsent draft only after auth settles and restore has completed
  useEffect(() => {
    if (authLoading || !draftRestored || result) return;
    void saveDraft(draftKey, { mode, email, phone, churchLabel, attendees, idemKey });
  }, [authLoading, draftRestored, draftKey, mode, email, phone, churchLabel, attendees, idemKey, result]);

  const updateAttendee = (idx: number, patch: Partial<AttendeeDraft>) => {
    setAttendees((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  const addAttendee = () => {
    setAttendees((prev) => [...prev, emptyAttendee()]);
  };

  const removeAttendee = (idx: number) => {
    setAttendees((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleModeChange = (nextMode: 'self' | 'group') => {
    setMode(nextMode);
    if (nextMode === 'self' && profile) {
      setAttendees([emptyAttendee({ name: profile.fullName, phone: profile.phone })]);
    }
  };

  const occDisplay = event ? getOccurrenceDisplay(event, selectedOccurrence, units) : null;

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    if (!event || !code || !occDisplay) return;
    setSubmitError(null);
    setFieldErrors({});
    setSubmitting(true);

    try {
      const payload = {
        occurrenceKey: event.recurrence ? (selectedOccurrence?.occurrenceKey ?? occParam) : 'single',
        mode,
        email,
        phone,
        churchLabel,
        attendees: attendees.map(({ clientId: _clientId, ...a }) => ({
          ...a,
          under18: mode === 'self' ? false : isEffectiveUnder18({ ...a, clientId: _clientId }),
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

      setSubmittedTickets(
        buildTicketSummaries({ event, occ: occDisplay, occParam, attendees, mode, result: res }),
      );
      setResult(res);
      markUserRegistered();
      await deleteDraft(draftKey);
      setIdemKey(createIdempotencyKey());

      await saveTickets(
        buildTicketSummaries({
          event,
          occ: occDisplay,
          occParam,
          attendees,
          mode,
          result: res,
          includeLocalMeta: true,
        }),
      );
      showToast(res.status === 'confirmed' ? 'Registration confirmed.' : 'Registration saved.');
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        setFieldErrors(err.fields);
        const firstKey = Object.keys(err.fields)[0];
        if (firstKey) {
          window.setTimeout(() => {
            const el =
              document.getElementById(firstKey) ||
              document.querySelector<HTMLElement>('[aria-invalid="true"]');
            el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el?.focus();
          }, 0);
        }
      }
      if (
        err instanceof ApiError &&
        err.code === 'CONFLICT' &&
        /idempotency/i.test(err.message)
      ) {
        setIdemKey(createIdempotencyKey());
      }
      setSubmitError(err instanceof Error ? err.message : 'Could not submit registration.');
    } finally {
      setSubmitting(false);
      if (!profile) {
        setTurnstileToken('');
        setTurnstileResetKey((k) => k + 1);
      }
    }
  };

  const requiresMember = Boolean(event && event.registration.eligibility === 'members' && !profile);
  const requiresLeader = Boolean(
    event &&
      event.registration.eligibility === 'leaders' &&
      (!profile || !isAnyLeader(profile.assignments, profile.isSuperAdmin)),
  );

  return {
    authLoading,
    profile,
    event,
    availability,
    loadError,
    retryLoad,
    occDisplay,
    mode,
    handleModeChange,
    email,
    setEmail,
    phone,
    setPhone,
    churchLabel,
    setChurchLabel,
    attendees,
    updateAttendee,
    addAttendee,
    removeAttendee,
    privacyConsent,
    setPrivacyConsent,
    groupConsent,
    setGroupConsent,
    setTurnstileToken,
    turnstileResetKey,
    submitting,
    submitError,
    fieldErrors,
    result,
    submittedTickets,
    requiresMember,
    requiresLeader,
    handleSubmit,
  };
}