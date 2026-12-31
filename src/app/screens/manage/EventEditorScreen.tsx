import { useEffect, useMemo, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import {
  DEFAULT_GROUP_SIZE,
  DEFAULT_HOLD_HOURS,
  DEFAULT_REMINDERS,
  DEFAULT_SERIES_OPENS_DAYS,
  NIGERIAN_STATES,
  REMINDER_OPTIONS,
  WEEKDAY_FULL,
  WEEKDAY_SHORT,
} from '@shared/constants';
import { findClashes } from '@shared/clashes';
import {
  formatDateTime,
  formatLocalDateTimeInput,
  parseLocalDateTimeInput,
} from '@shared/format';
import { isMissionAdmin } from '@shared/permissions';
import { expand } from '@shared/recurrence';
import type {
  BankAccount,
  ClashSummary,
  EventOccurrence,
  ManagedEvent,
  PublicEvent,
  RecurrenceFrequency,
  RecurrenceRule,
  ReminderOffset,
} from '@shared/types';
import { useApp } from '../../context';
import { ApiError, apiRequest } from '../../lib/api';
import { compressFlyer } from '../../lib/images';
import { Button } from '../../components/Button';
import { ClashPanel } from '../../components/ClashPanel';
import { Checkbox, Field, SelectInput, TextArea, TextInput } from '../../components/Field';
import { AppHeader } from '../../components/Nav';
import { ConfirmDialog } from '../../components/Sheet';
import { Banner, DetailSkeleton, ErrorState } from '../../components/States';
import styles from './EventEditorScreen.module.css';

interface UnitOption {
  id: string;
  name: string;
  level: string;
  bank: BankAccount | null;
}

const ONE_OFF_TIMEZONES = [
  'Africa/Lagos',
  'UTC',
  'Africa/Accra',
  'Africa/Johannesburg',
  'Africa/Nairobi',
  'Europe/London',
  'America/New_York',
] as const;

type SeriesEditScope = 'whole' | 'single' | 'following';

export default function EventEditorScreen({ id }: { id?: string }) {
  const { route } = useLocation();
  const isNew = !id || id === 'new';
  const { catalogue, categories, profile, refreshCatalogue, showToast } = useApp();

  const [loading, setLoading] = useState(!isNew);
  const [loadedEvent, setLoadedEvent] = useState<ManagedEvent | null>(null);
  const [unitOptions, setUnitOptions] = useState<UnitOption[]>([]);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [status, setStatus] = useState<ManagedEvent['status']>('draft');
  const [originalIsSeries, setOriginalIsSeries] = useState(false);

  // Core fields
  const [unitId, setUnitId] = useState('');
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState('cat-ay-programme');
  const [description, setDescription] = useState('');
  const [startInput, setStartInput] = useState('2027-01-09T16:00');
  const [endInput, setEndInput] = useState('2027-01-09T18:00');
  const [timezone, setTimezone] = useState('Africa/Lagos');
  const [allDay, setAllDay] = useState(false);
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [venue, setVenue] = useState('');
  const [street, setStreet] = useState('');
  const [town, setTown] = useState('');
  const [state, setState] = useState<string>('FCT');
  const [onlineLink, setOnlineLink] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [flyerKey, setFlyerKey] = useState<string | null>(null);
  const [uploadingFlyer, setUploadingFlyer] = useState(false);

  // Recurrence
  const [repeats, setRepeats] = useState(false);
  const [freq, setFreq] = useState<RecurrenceFrequency>('weekly');
  const [interval, setIntervalNum] = useState(1);
  const [weekdays, setWeekdays] = useState<number[]>([6]);
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [nth, setNth] = useState<1 | 2 | 3 | 4 | -1>(1);
  const [monthlyWeekday, setMonthlyWeekday] = useState(6);
  const [endMode, setEndMode] = useState<RecurrenceRule['endMode']>('never');
  const [untilDate, setUntilDate] = useState('');
  const [count, setCount] = useState(12);

  // Series editing scope ("This occurrence only" / "This and following")
  const [seriesScope, setSeriesScope] = useState<SeriesEditScope>('whole');
  const [targetOccKey, setTargetOccKey] = useState('');
  const [occCancelOpen, setOccCancelOpen] = useState(false);
  const [occCancelReason, setOccCancelReason] = useState('');

  // Reminders & notify
  const [reminders, setReminders] = useState<ReminderOffset[]>([...DEFAULT_REMINDERS]);
  const [notifyMembers, setNotifyMembers] = useState(true);

  // Registration & bank
  const [regEnabled, setRegEnabled] = useState(false);
  const [eligibility, setEligibility] = useState<'public' | 'members' | 'leaders'>('public');
  const [capacity, setCapacity] = useState('');
  const [regOpensInput, setRegOpensInput] = useState('');
  const [regClosesInput, setRegClosesInput] = useState('');
  const [feeNaira, setFeeNaira] = useState('0');
  const [holdHours, setHoldHours] = useState(String(DEFAULT_HOLD_HOURS));
  const [groupEnabled, setGroupEnabled] = useState(true);
  const [groupMaxSize, setGroupMaxSize] = useState(String(DEFAULT_GROUP_SIZE));
  const [seriesOpensDays, setSeriesOpensDays] = useState(String(DEFAULT_SERIES_OPENS_DAYS));
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');

  // Clash / destructive state
  const [clashSummary, setClashSummary] = useState<ClashSummary | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [hideOpen, setHideOpen] = useState(false);
  const [hideReason, setHideReason] = useState('');

  const upcomingOccurrences = useMemo(() => {
    if (!loadedEvent || !loadedEvent.recurrence) return [];
    return expand(loadedEvent, loadedEvent.exceptions, Date.now(), Date.now() + 185 * 86400000);
  }, [loadedEvent]);

  const applySeriesScopeFields = (
    nextScope: SeriesEditScope,
    occKey: string,
    baseEvent: ManagedEvent | null = loadedEvent,
    occs: ReadonlyArray<EventOccurrence> = upcomingOccurrences,
  ) => {
    if (!baseEvent) return;

    if (nextScope === 'whole') {
      setStartInput(formatLocalDateTimeInput(baseEvent.startAt));
      setEndInput(formatLocalDateTimeInput(baseEvent.endAt));
      setAllDay(baseEvent.allDay);
      setTitle(baseEvent.title);
      setDescription(baseEvent.description);
      setOnlineOnly(baseEvent.onlineOnly);
      setVenue(baseEvent.venue);
      setStreet(baseEvent.street);
      setTown(baseEvent.town);
      setState(baseEvent.state);
      setOnlineLink(baseEvent.onlineLink);
      return;
    }

    const durationMs = Math.max(60 * 1000, baseEvent.endAt - baseEvent.startAt);
    const matched = occs.find((o) => o.occurrenceKey === occKey);

    if (nextScope === 'single') {
      if (matched) {
        setStartInput(formatLocalDateTimeInput(matched.startAt));
        setEndInput(formatLocalDateTimeInput(matched.endAt));
        setAllDay(matched.allDay);
        setTitle(matched.title);
        setDescription(matched.description);
        setOnlineOnly(matched.onlineOnly);
        setVenue(matched.venue);
        setStreet(matched.street);
        setTown(matched.town);
        setState(matched.state);
        setOnlineLink(matched.onlineLink);
      } else {
        const parsedStart = parseLocalDateTimeInput(occKey);
        if (parsedStart !== null) {
          setStartInput(formatLocalDateTimeInput(parsedStart));
          setEndInput(formatLocalDateTimeInput(parsedStart + durationMs));
        }
      }
      return;
    }

    // 'following': keep base series details and set start/end to the occurrence's scheduled date & time
    // (using occKey rather than a single-date exception override so startAt stays on splitDate)
    setTitle(baseEvent.title);
    setDescription(baseEvent.description);
    setOnlineOnly(baseEvent.onlineOnly);
    setVenue(baseEvent.venue);
    setStreet(baseEvent.street);
    setTown(baseEvent.town);
    setState(baseEvent.state);
    setOnlineLink(baseEvent.onlineLink);
    setAllDay(baseEvent.allDay);

    const parsedStart = parseLocalDateTimeInput(occKey);
    if (parsedStart !== null) {
      setStartInput(formatLocalDateTimeInput(parsedStart));
      setEndInput(formatLocalDateTimeInput(parsedStart + durationMs));
    } else if (matched) {
      setStartInput(formatLocalDateTimeInput(matched.startAt));
      setEndInput(formatLocalDateTimeInput(matched.endAt));
    }
  };

  const handleScopeChange = (nextScope: SeriesEditScope) => {
    setSeriesScope(nextScope);
    setFieldErrors((prev) => {
      if (!prev['startAt'] && !prev['endAt']) return prev;
      const next = { ...prev };
      delete next['startAt'];
      delete next['endAt'];
      return next;
    });
    applySeriesScopeFields(nextScope, targetOccKey);
  };

  const handleTargetOccChange = (nextOccKey: string) => {
    setTargetOccKey(nextOccKey);
    setFieldErrors((prev) => {
      if (!prev['startAt'] && !prev['endAt']) return prev;
      const next = { ...prev };
      delete next['startAt'];
      delete next['endAt'];
      return next;
    });
    applySeriesScopeFields(seriesScope, nextOccKey);
  };

  useEffect(() => {
    void (async () => {
      try {
        const ov = await apiRequest<{ units: UnitOption[] }>('/api/manage/overview');
        setUnitOptions(ov.units);
        if (isNew && ov.units[0]) {
          setUnitId(ov.units[0].id);
          if (ov.units[0].bank) {
            setBankName(ov.units[0].bank.bankName);
            setAccountName(ov.units[0].bank.accountName);
            setAccountNumber(ov.units[0].bank.accountNumber);
          }
        }
        if (!isNew && id) {
          const res = await apiRequest<{ event: ManagedEvent }>(
            `/api/manage/events/${encodeURIComponent(id)}`,
          );
          const ev = res.event;
          setLoadedEvent(ev);
          setVersion(ev.version);
          setStatus(ev.status);
          setOriginalIsSeries(ev.recurrence !== null);
          setUnitId(ev.unitId);
          setTitle(ev.title);
          setCategoryId(ev.categoryId);
          setDescription(ev.description);
          setStartInput(formatLocalDateTimeInput(ev.startAt));
          setEndInput(formatLocalDateTimeInput(ev.endAt));
          setTimezone(ev.timezone || 'Africa/Lagos');
          setAllDay(ev.allDay);
          setOnlineOnly(ev.onlineOnly);
          setVenue(ev.venue);
          setStreet(ev.street);
          setTown(ev.town);
          setState(ev.state);
          setOnlineLink(ev.onlineLink);
          setContactName(ev.contactName);
          setContactPhone(ev.contactPhone);
          setFlyerKey(ev.flyerKey);
          setReminders(ev.reminders);
          setNotifyMembers(ev.notifyMembers);
          if (ev.recurrence) {
            setRepeats(true);
            setFreq(ev.recurrence.freq);
            setIntervalNum(ev.recurrence.interval);
            if (ev.recurrence.weekdays) setWeekdays(ev.recurrence.weekdays);
            if (ev.recurrence.dayOfMonth) setDayOfMonth(ev.recurrence.dayOfMonth);
            if (ev.recurrence.nth) setNth(ev.recurrence.nth);
            if (ev.recurrence.weekday !== undefined) setMonthlyWeekday(ev.recurrence.weekday);
            setEndMode(ev.recurrence.endMode);
            setUntilDate(ev.recurrence.untilDate ?? '');
            setCount(ev.recurrence.count ?? 12);
            const upcomingOccs = expand(ev, ev.exceptions, Date.now(), Date.now() + 185 * 86400000);
            setTargetOccKey(upcomingOccs[0]?.occurrenceKey ?? formatLocalDateTimeInput(ev.startAt));
          }
          setRegEnabled(ev.registration.enabled);
          setEligibility(ev.registration.eligibility);
          setCapacity(ev.registration.capacity ? String(ev.registration.capacity) : '');
          setRegOpensInput(ev.registration.opensAt ? formatLocalDateTimeInput(ev.registration.opensAt) : '');
          setRegClosesInput(ev.registration.closesAt ? formatLocalDateTimeInput(ev.registration.closesAt) : '');
          setFeeNaira(String(Math.round(ev.registration.feeKobo / 100)));
          setHoldHours(ev.registration.holdHours ? String(ev.registration.holdHours) : '');
          setGroupEnabled(ev.registration.groupEnabled);
          setGroupMaxSize(String(ev.registration.groupMaxSize));
          setSeriesOpensDays(String(ev.registration.seriesOpensDaysBefore));
          if (ev.bank) {
            setBankName(ev.bank.bankName);
            setAccountName(ev.bank.accountName);
            setAccountNumber(ev.bank.accountNumber);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load event.');
      } finally {
        setLoading(false);
      }
    })();
  }, [id, isNew]);

  const handleFlyerChange = async (file: File | undefined) => {
    if (!file) return;
    setUploadingFlyer(true);
    try {
      const compressed = await compressFlyer(file);
      const form = new FormData();
      form.set('flyer', compressed, 'flyer.jpg');
      const res = await apiRequest<{ key: string }>('/api/manage/flyer', {
        method: 'POST',
        body: form,
      });
      setFlyerKey(res.key);
      showToast('Flyer uploaded.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not upload flyer.', 'danger');
    } finally {
      setUploadingFlyer(false);
    }
  };

  const buildPayload = (targetStatus: 'draft' | 'published', clashOverride: boolean) => {
    const startAt = parseLocalDateTimeInput(startInput) ?? Date.now();
    const endAt = parseLocalDateTimeInput(endInput) ?? startAt + 7200000;
    const maxInterval = freq === 'weekly' ? 4 : freq === 'daily' ? 30 : 12;
    const recurrence: RecurrenceRule | null = repeats
      ? {
          freq,
          interval: Math.max(1, Math.min(maxInterval, interval)),
          weekdays: freq === 'weekly' ? weekdays : undefined,
          dayOfMonth: freq === 'monthly_date' ? Math.max(1, Math.min(31, dayOfMonth)) : undefined,
          nth: freq === 'monthly_nth' ? nth : undefined,
          weekday: freq === 'monthly_nth' ? monthlyWeekday : undefined,
          endMode,
          untilDate: endMode === 'until_date' && untilDate ? untilDate : undefined,
          count: endMode === 'count' ? count : undefined,
        }
      : null;

    const fee = Math.max(0, Math.round(Number(feeNaira) || 0));
    const cap = capacity.trim() ? Math.max(1, Math.round(Number(capacity))) : null;
    const hold =
      fee > 0 && holdHours.trim() ? Math.max(1, Math.min(168, Math.round(Number(holdHours)))) : null;
    const opensAt = !repeats && regOpensInput ? parseLocalDateTimeInput(regOpensInput) : null;
    const closesAt = !repeats && regClosesInput ? parseLocalDateTimeInput(regClosesInput) : null;

    return {
      unitId,
      title,
      categoryId,
      description,
      startAt,
      endAt,
      allDay,
      timezone: repeats ? 'Africa/Lagos' : timezone,
      onlineOnly,
      venue,
      street,
      town,
      state,
      onlineLink,
      contactName,
      contactPhone,
      flyerKey,
      recurrence,
      reminders,
      notifyMembers,
      status: targetStatus,
      registration: {
        enabled: regEnabled,
        eligibility,
        capacity: cap,
        opensAt,
        closesAt,
        seriesOpensDaysBefore: Math.max(1, Math.min(60, Number(seriesOpensDays) || 7)),
        feeNaira: fee,
        holdHours: hold,
        groupEnabled,
        groupMaxSize: Math.max(1, Math.min(50, Number(groupMaxSize) || 30)),
      },
      bank:
        fee > 0 && bankName && accountName && accountNumber
          ? { bankName, accountName, accountNumber }
          : null,
      clashOverride,
      version,
    };
  };

  const applyFieldErrorFocus = (err: unknown) => {
    if (err instanceof ApiError && err.fields) {
      setFieldErrors(err.fields);
      const map: Record<string, string> = {
        title: 'ev-title',
        startAt: 'ev-start',
        endAt: 'ev-end',
        venue: 'ev-venue',
        town: 'ev-town',
        onlineLink: 'ev-link',
        contactName: 'ev-cname',
        contactPhone: 'ev-cphone',
        'bank.bankName': 'ev-bname',
        'bank.accountName': 'ev-baname',
        'bank.accountNumber': 'ev-banum',
      };
      const firstKey = Object.keys(err.fields)[0];
      if (firstKey) {
        const elId = map[firstKey] || firstKey;
        document.getElementById(elId)?.focus();
      }
    }
  };

  const submitSave = async (targetStatus: 'draft' | 'published', overrideClash = false) => {
    setError(null);
    setFieldErrors({});
    const payload = buildPayload(targetStatus, overrideClash);

    // Run client-side clash detection against a fresh catalogue snapshot before publishing
    if (targetStatus === 'published' && !overrideClash) {
      const fresh = (await refreshCatalogue(true)) ?? catalogue;
      if (fresh) {
        const candidate: PublicEvent = {
          id: id && id !== 'new' ? id : 'candidate',
          familyId: 'candidate',
          code: 'AAAAAA',
          slug: 'candidate',
          unitId: payload.unitId,
          title: payload.title,
          categoryId: payload.categoryId,
          description: payload.description,
          startAt: payload.startAt,
          endAt: payload.endAt,
          allDay: payload.allDay,
          timezone: payload.timezone,
          onlineOnly: payload.onlineOnly,
          venue: payload.venue,
          street: payload.street,
          town: payload.town,
          state: payload.state,
          onlineLink: payload.onlineLink,
          contactName: payload.contactName,
          contactPhone: payload.contactPhone,
          flyerKey: payload.flyerKey,
          recurrence: payload.recurrence,
          seriesEndDate: null,
          prevEventId: null,
          status: 'published',
          hiddenReason: null,
          cancelledReason: null,
          reminders: payload.reminders,
          registration: {
            ...payload.registration,
            feeKobo: payload.registration.feeNaira * 100,
          },
          exceptions: [],
          version: 1,
          updatedAt: Date.now(),
        };
        const clashes = findClashes({
          candidate,
          existingEvents: fresh.events,
          units: fresh.units,
          fromMs: Math.min(Date.now(), payload.startAt),
        });
        if (clashes.direct.length > 0 || clashes.below.length > 0) {
          setClashSummary(clashes);
          return;
        }
      }
    }

    setSaving(true);
    try {
      if (isNew) {
        await apiRequest<{ id: string }>('/api/manage/events', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast(targetStatus === 'published' ? 'Event published.' : 'Draft saved.');
      } else if (status === 'published' && originalIsSeries && seriesScope === 'single') {
        if (!targetOccKey) {
          setError('Choose which occurrence date to update.');
          setSaving(false);
          return;
        }
        await apiRequest(`/api/manage/events/${encodeURIComponent(id!)}/exceptions`, {
          method: 'PUT',
          body: JSON.stringify({
            occurrenceKey: targetOccKey,
            cancelled: false,
            reason: null,
            startAt: payload.startAt,
            endAt: payload.endAt,
            allDay: payload.allDay,
            venue: payload.onlineOnly ? '' : payload.venue,
            town: payload.onlineOnly ? '' : payload.town,
            street: payload.onlineOnly ? '' : payload.street,
            state: payload.state,
            onlineOnly: payload.onlineOnly,
            onlineLink: payload.onlineLink,
            title: payload.title,
            description: payload.description,
            clashOverride: overrideClash,
          }),
        });
        showToast('Single occurrence updated.');
      } else if (status === 'published' && originalIsSeries && seriesScope === 'following') {
        if (!targetOccKey) {
          setError('Choose the starting date for this and following occurrences.');
          setSaving(false);
          return;
        }
        const splitDate = targetOccKey.slice(0, 10);
        const startDateKey = startInput.slice(0, 10);
        if (startDateKey && startDateKey < splitDate) {
          setFieldErrors({ startAt: `Must be on or after ${splitDate}.` });
          setError(`Start date for this and following occurrences must be on or after ${splitDate}.`);
          document.getElementById('ev-start')?.focus();
          setSaving(false);
          return;
        }
        await apiRequest(`/api/manage/events/${encodeURIComponent(id!)}/split`, {
          method: 'POST',
          body: JSON.stringify({
            splitDate,
            event: payload,
            clashOverride: overrideClash,
          }),
        });
        showToast('Series updated from selected date onward.');
      } else {
        await apiRequest(`/api/manage/events/${encodeURIComponent(id!)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast(targetStatus === 'published' ? 'Event saved.' : 'Draft updated.');
      }
      await refreshCatalogue(true);
      route('/manage');
    } catch (err) {
      applyFieldErrorFocus(err);
      setError(err instanceof Error ? err.message : 'Could not save event.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelSingleOccurrence = async () => {
    if (!id || isNew || !targetOccKey) return;
    try {
      await apiRequest(`/api/manage/events/${encodeURIComponent(id)}/exceptions`, {
        method: 'PUT',
        body: JSON.stringify({
          occurrenceKey: targetOccKey,
          cancelled: true,
          reason: occCancelReason.trim() || 'Cancelled by organiser',
          startAt: null,
          endAt: null,
          allDay: null,
          venue: null,
          town: null,
          street: null,
          state: null,
          onlineOnly: null,
          onlineLink: null,
          title: null,
          description: null,
        }),
      });
      showToast('Occurrence cancelled.');
      setOccCancelOpen(false);
      setOccCancelReason('');
      await refreshCatalogue(true);
      route('/manage');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not cancel occurrence.', 'danger');
    }
  };

  const handleDeleteDraft = async () => {
    if (!id || isNew) return;
    try {
      await apiRequest(`/api/manage/events/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      showToast('Draft deleted.');
      setDeleteOpen(false);
      route('/manage');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete draft.', 'danger');
    }
  };

  const handleCancelEvent = async () => {
    if (!id || isNew) return;
    try {
      await apiRequest(`/api/manage/events/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason }),
      });
      showToast('Event cancelled.');
      setCancelOpen(false);
      await refreshCatalogue(true);
      route('/manage');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not cancel.', 'danger');
    }
  };

  const handleToggleHide = async () => {
    if (!id || isNew) return;
    const hide = status !== 'hidden';
    try {
      await apiRequest(`/api/admin/events/${encodeURIComponent(id)}/hide`, {
        method: 'POST',
        body: JSON.stringify({ hidden: hide, reason: hideReason }),
      });
      showToast(hide ? 'Event hidden.' : 'Event restored.');
      setHideOpen(false);
      await refreshCatalogue(true);
      route('/manage');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update visibility.', 'danger');
    }
  };

  const admin = profile ? isMissionAdmin(profile.assignments, profile.isSuperAdmin) : false;
  const endMsPreview = parseLocalDateTimeInput(endInput) ?? Date.now();
  const isPastPublished = !isNew && status === 'published' && !originalIsSeries && endMsPreview < Date.now();

  return (
    <div>
      <AppHeader backHref="/manage" title={isNew ? 'New event' : 'Edit event'} />
      <div class="container-form stack-4">
        {loading ? (
          <DetailSkeleton />
        ) : (
          <>
            {error && <ErrorState message={error} />}

            {isPastPublished && (
              <Banner tone="neutral" icon="clock">
                This event has ended and is read-only.
              </Banner>
            )}

            {!isNew && status === 'published' && originalIsSeries && (
              <section class={styles.scopeBox} aria-label="Series edit scope">
                <strong>Editing a recurring series</strong>
                <div class={styles.scopeTabs}>
                  <Button
                    variant={seriesScope === 'whole' ? 'primary' : 'secondary'}
                    compact
                    onClick={() => handleScopeChange('whole')}
                  >
                    Whole series
                  </Button>
                  <Button
                    variant={seriesScope === 'single' ? 'primary' : 'secondary'}
                    compact
                    onClick={() => handleScopeChange('single')}
                  >
                    This occurrence only
                  </Button>
                  <Button
                    variant={seriesScope === 'following' ? 'primary' : 'secondary'}
                    compact
                    onClick={() => handleScopeChange('following')}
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
                        onChange={(e) =>
                          handleTargetOccChange((e.currentTarget as HTMLSelectElement).value)
                        }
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
                        onInput={(e) =>
                          handleTargetOccChange((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                    )}
                  </Field>
                )}
                {seriesScope === 'single' && (
                  <Button variant="danger" compact onClick={() => setOccCancelOpen(true)}>
                    Cancel just this date
                  </Button>
                )}
              </section>
            )}

            {clashSummary && (
              <ClashPanel
                summary={clashSummary}
                publishing={saving}
                onChangeDate={() => setClashSummary(null)}
                onPublishAnyway={() => void submitSave('published', true)}
              />
            )}

            <Field id="ev-unit" label="Publishing as" required>
              <SelectInput
                id="ev-unit"
                value={unitId}
                disabled={!isNew}
                onChange={(e) => {
                  const v = (e.currentTarget as HTMLSelectElement).value;
                  setUnitId(v);
                  const u = unitOptions.find((x) => x.id === v);
                  if (isNew && u?.bank) {
                    setBankName(u.bank.bankName);
                    setAccountName(u.bank.accountName);
                    setAccountNumber(u.bank.accountNumber);
                  }
                }}
              >
                {unitOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </SelectInput>
            </Field>

            <Field id="ev-title" label="Title" required error={fieldErrors['title']}>
              <TextInput
                id="ev-title"
                required
                minLength={3}
                maxLength={100}
                invalid={Boolean(fieldErrors['title'])}
                value={title}
                onInput={(e) => setTitle((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>

            <Field id="ev-cat" label="Category" required>
              <SelectInput
                id="ev-cat"
                value={categoryId}
                onChange={(e) => setCategoryId((e.currentTarget as HTMLSelectElement).value)}
              >
                {categories
                  .filter((c) => c.active || c.id === categoryId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </SelectInput>
            </Field>

            <Field id="ev-desc" label="Description">
              <TextArea
                id="ev-desc"
                maxLength={5000}
                value={description}
                onInput={(e) => setDescription((e.currentTarget as HTMLTextAreaElement).value)}
              />
            </Field>

            <Checkbox
              id="ev-allday"
              checked={allDay}
              onChange={setAllDay}
              label="All-day event"
            />

            <Field id="ev-start" label="Start (Africa/Lagos)" required error={fieldErrors['startAt']}>
              <TextInput
                id="ev-start"
                type="datetime-local"
                invalid={Boolean(fieldErrors['startAt'])}
                value={startInput}
                onInput={(e) => setStartInput((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>

            <Field id="ev-end" label="End (Africa/Lagos)" required error={fieldErrors['endAt']}>
              <TextInput
                id="ev-end"
                type="datetime-local"
                invalid={Boolean(fieldErrors['endAt'])}
                value={endInput}
                onInput={(e) => setEndInput((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>

            {!repeats && (
              <Field id="ev-tz" label="Event time zone" hint="For one-off events outside Nigeria, both times are shown.">
                <SelectInput
                  id="ev-tz"
                  value={timezone}
                  onChange={(e) => setTimezone((e.currentTarget as HTMLSelectElement).value)}
                >
                  {ONE_OFF_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </SelectInput>
              </Field>
            )}

            {(isNew || status === 'draft' || originalIsSeries) && (
              <div class="stack-3">
                <Checkbox
                  id="ev-repeat"
                  checked={repeats}
                  disabled={!isNew && status === 'published'}
                  onChange={setRepeats}
                  label="Repeats (recurring programme)"
                />
                {repeats && (
                  <div class="stack-3">
                    <Field id="ev-freq" label="Repeat pattern">
                      <SelectInput
                        id="ev-freq"
                        value={freq}
                        onChange={(e) =>
                          setFreq(
                            (e.currentTarget as HTMLSelectElement).value as RecurrenceFrequency,
                          )
                        }
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly_date">Monthly on date</option>
                        <option value="monthly_nth">Monthly on weekday</option>
                      </SelectInput>
                    </Field>
                    <Field
                      id="ev-interval"
                      label={freq === 'weekly' ? 'Every N weeks (1–4)' : freq === 'daily' ? 'Every N days (1–30)' : 'Every N months (1–12)'}
                    >
                      <TextInput
                        id="ev-interval"
                        type="number"
                        min={1}
                        max={freq === 'weekly' ? 4 : freq === 'daily' ? 30 : 12}
                        value={interval}
                        onInput={(e) =>
                          setIntervalNum(Number((e.currentTarget as HTMLInputElement).value) || 1)
                        }
                      />
                    </Field>
                    {freq === 'weekly' && (
                      <div class={styles.weekdayRow}>
                        {WEEKDAY_SHORT.map((lbl, idx) => (
                          <Checkbox
                            key={lbl}
                            id={`wd-${idx}`}
                            checked={weekdays.includes(idx)}
                            onChange={(c) =>
                              setWeekdays((prev) =>
                                c
                                  ? Array.from(new Set([...prev, idx]))
                                  : prev.filter((x) => x !== idx),
                              )
                            }
                            label={lbl}
                          />
                        ))}
                      </div>
                    )}
                    {freq === 'monthly_date' && (
                      <Field id="ev-dom" label="Day of month (1–31)" hint="Months without that date are skipped.">
                        <TextInput
                          id="ev-dom"
                          type="number"
                          min={1}
                          max={31}
                          value={dayOfMonth}
                          onInput={(e) =>
                            setDayOfMonth(Number((e.currentTarget as HTMLInputElement).value) || 1)
                          }
                        />
                      </Field>
                    )}
                    {freq === 'monthly_nth' && (
                      <div class="stack-3">
                        <Field id="ev-nth" label="Which week of the month">
                          <SelectInput
                            id="ev-nth"
                            value={String(nth)}
                            onChange={(e) =>
                              setNth(Number((e.currentTarget as HTMLSelectElement).value) as 1 | 2 | 3 | 4 | -1)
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
                            value={String(monthlyWeekday)}
                            onChange={(e) =>
                              setMonthlyWeekday(Number((e.currentTarget as HTMLSelectElement).value))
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
                        value={endMode}
                        onChange={(e) =>
                          setEndMode(
                            (e.currentTarget as HTMLSelectElement).value as RecurrenceRule['endMode'],
                          )
                        }
                      >
                        <option value="never">Never</option>
                        <option value="until_date">On date</option>
                        <option value="count">After number of times</option>
                      </SelectInput>
                    </Field>
                    {endMode === 'until_date' && (
                      <Field id="ev-until" label="End date">
                        <TextInput
                          id="ev-until"
                          type="date"
                          value={untilDate}
                          onInput={(e) => setUntilDate((e.currentTarget as HTMLInputElement).value)}
                        />
                      </Field>
                    )}
                    {endMode === 'count' && (
                      <Field id="ev-count" label="Occurrences (max 520)">
                        <TextInput
                          id="ev-count"
                          type="number"
                          min={1}
                          max={520}
                          value={count}
                          onInput={(e) =>
                            setCount(Number((e.currentTarget as HTMLInputElement).value) || 1)
                          }
                        />
                      </Field>
                    )}
                  </div>
                )}
              </div>
            )}

            <Checkbox
              id="ev-online"
              checked={onlineOnly}
              onChange={setOnlineOnly}
              label="Online only"
            />

            {!onlineOnly && (
              <div class="stack-3">
                <Field id="ev-venue" label="Venue" required>
                  <TextInput
                    id="ev-venue"
                    maxLength={120}
                    value={venue}
                    onInput={(e) => setVenue((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Field id="ev-street" label="Street address (optional)">
                  <TextInput
                    id="ev-street"
                    maxLength={200}
                    value={street}
                    onInput={(e) => setStreet((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Field id="ev-town" label="Town" required>
                  <TextInput
                    id="ev-town"
                    maxLength={60}
                    value={town}
                    onInput={(e) => setTown((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Field id="ev-state" label="State" required>
                  <SelectInput
                    id="ev-state"
                    value={state}
                    onChange={(e) => setState((e.currentTarget as HTMLSelectElement).value)}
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

            <Field id="ev-link" label={onlineOnly ? 'Online link (https)' : 'Online link (optional https)'}>
              <TextInput
                id="ev-link"
                type="url"
                placeholder="https://..."
                value={onlineLink}
                onInput={(e) => setOnlineLink((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>

            <Field id="ev-cname" label="Contact name" required>
              <TextInput
                id="ev-cname"
                required
                value={contactName}
                onInput={(e) => setContactName((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>
            <Field id="ev-cphone" label="Contact phone" required>
              <TextInput
                id="ev-cphone"
                type="tel"
                required
                value={contactPhone}
                onInput={(e) => setContactPhone((e.currentTarget as HTMLInputElement).value)}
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
                  void handleFlyerChange((e.currentTarget as HTMLInputElement).files?.[0])
                }
              />
              {flyerKey && <span class="muted">Flyer ready</span>}
            </Field>

            <section class="stack-2">
              <h2>Reminders</h2>
              {REMINDER_OPTIONS.map((opt) => (
                <Checkbox
                  key={opt.value}
                  id={`rem-${opt.value}`}
                  checked={reminders.includes(opt.value)}
                  onChange={(c) =>
                    setReminders((prev) =>
                      c ? Array.from(new Set([...prev, opt.value])) : prev.filter((x) => x !== opt.value),
                    )
                  }
                  label={opt.label}
                />
              ))}
              {isNew && (
                <Checkbox
                  id="ev-notify"
                  checked={notifyMembers}
                  onChange={setNotifyMembers}
                  label="Notify members when first published"
                />
              )}
            </section>

            <section class="stack-3">
              <h2>Registration</h2>
              <Checkbox
                id="ev-reg-en"
                checked={regEnabled}
                onChange={setRegEnabled}
                label="Turn on registration"
              />
              {regEnabled && (
                <>
                  <Field id="ev-elig" label="Who may register">
                    <SelectInput
                      id="ev-elig"
                      value={eligibility}
                      onChange={(e) =>
                        setEligibility(
                          (e.currentTarget as HTMLSelectElement).value as
                            | 'public'
                            | 'members'
                            | 'leaders',
                        )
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
                      value={capacity}
                      onInput={(e) => setCapacity((e.currentTarget as HTMLInputElement).value)}
                    />
                  </Field>
                  {repeats ? (
                    <Field id="ev-open-days" label="Open registration N days before each date">
                      <TextInput
                        id="ev-open-days"
                        type="number"
                        min={1}
                        max={60}
                        value={seriesOpensDays}
                        onInput={(e) =>
                          setSeriesOpensDays((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                    </Field>
                  ) : (
                    <>
                      <Field id="ev-reg-opens" label="Registration opens (optional, Africa/Lagos)">
                        <TextInput
                          id="ev-reg-opens"
                          type="datetime-local"
                          value={regOpensInput}
                          onInput={(e) =>
                            setRegOpensInput((e.currentTarget as HTMLInputElement).value)
                          }
                        />
                      </Field>
                      <Field id="ev-reg-closes" label="Registration closes (optional, Africa/Lagos)">
                        <TextInput
                          id="ev-reg-closes"
                          type="datetime-local"
                          value={regClosesInput}
                          onInput={(e) =>
                            setRegClosesInput((e.currentTarget as HTMLInputElement).value)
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
                      value={feeNaira}
                      onInput={(e) => setFeeNaira((e.currentTarget as HTMLInputElement).value)}
                    />
                  </Field>
                  {Number(feeNaira) > 0 && (
                    <>
                      <Field id="ev-hold" label="Payment hold hours (blank = off, 1–168)">
                        <TextInput
                          id="ev-hold"
                          type="number"
                          min={1}
                          max={168}
                          value={holdHours}
                          onInput={(e) => setHoldHours((e.currentTarget as HTMLInputElement).value)}
                        />
                      </Field>
                      <Field id="ev-bname" label="Bank name" required>
                        <TextInput
                          id="ev-bname"
                          value={bankName}
                          onInput={(e) => setBankName((e.currentTarget as HTMLInputElement).value)}
                        />
                      </Field>
                      <Field id="ev-baname" label="Account name" required>
                        <TextInput
                          id="ev-baname"
                          value={accountName}
                          onInput={(e) =>
                            setAccountName((e.currentTarget as HTMLInputElement).value)
                          }
                        />
                      </Field>
                      <Field id="ev-banum" label="Account number (10 digits)" required>
                        <TextInput
                          id="ev-banum"
                          inputMode="numeric"
                          maxLength={10}
                          value={accountNumber}
                          onInput={(e) =>
                            setAccountNumber((e.currentTarget as HTMLInputElement).value)
                          }
                        />
                      </Field>
                    </>
                  )}
                  <Checkbox
                    id="ev-grp"
                    checked={groupEnabled}
                    onChange={setGroupEnabled}
                    label="Allow group registration (members)"
                  />
                  {groupEnabled && (
                    <Field id="ev-grp-max" label="Max people per group (up to 50)">
                      <TextInput
                        id="ev-grp-max"
                        type="number"
                        min={1}
                        max={50}
                        value={groupMaxSize}
                        onInput={(e) => setGroupMaxSize((e.currentTarget as HTMLInputElement).value)}
                      />
                    </Field>
                  )}
                </>
              )}
            </section>

            <div class="stack-2">
              {!isPastPublished && (
                <Button
                  variant="primary"
                  fullWidth
                  loading={saving}
                  loadingText="Publishing..."
                  onClick={() => void submitSave('published', false)}
                >
                  {isNew || status === 'draft'
                    ? 'Publish event'
                    : originalIsSeries && seriesScope === 'single'
                      ? 'Save this occurrence'
                      : originalIsSeries && seriesScope === 'following'
                        ? 'Save this & following'
                        : 'Save changes'}
                </Button>
              )}
              {(isNew || status === 'draft') && (
                <Button
                  variant="secondary"
                  fullWidth
                  disabled={saving}
                  onClick={() => void submitSave('draft', true)}
                >
                  Save draft
                </Button>
              )}
              {!isNew && status === 'draft' && (
                <Button variant="danger" fullWidth onClick={() => setDeleteOpen(true)}>
                  Delete draft
                </Button>
              )}
              {!isNew && status === 'published' && (
                <Button variant="danger" fullWidth onClick={() => setCancelOpen(true)}>
                  Cancel event
                </Button>
              )}
              {!isNew && admin && (
                <Button variant="secondary" fullWidth onClick={() => setHideOpen(true)}>
                  {status === 'hidden' ? 'Unhide event' : 'Hide event (admin)'}
                </Button>
              )}
            </div>

            {status === 'hidden' && (
              <Banner tone="warn" icon="eyeOff">
                This event is currently hidden. Registration, reminders and payment holds are paused.
              </Banner>
            )}

            <ConfirmDialog
              open={deleteOpen}
              title="Delete this draft?"
              message="This draft has not been published and will be permanently removed."
              confirmLabel="Delete draft"
              onCancel={() => setDeleteOpen(false)}
              onConfirm={() => void handleDeleteDraft()}
            />

            <ConfirmDialog
              open={occCancelOpen}
              title="Cancel this occurrence?"
              message={`Cancelling ${targetOccKey.slice(0, 10)} notifies its registrants and leaves all other dates unchanged.`}
              confirmLabel="Cancel date"
              onCancel={() => setOccCancelOpen(false)}
              onConfirm={() => void handleCancelSingleOccurrence()}
            >
              <Field id="occ-cancel-reason" label="Reason">
                <TextInput
                  id="occ-cancel-reason"
                  placeholder="No AY this week: Camp Meeting"
                  value={occCancelReason}
                  onInput={(e) => setOccCancelReason((e.currentTarget as HTMLInputElement).value)}
                />
              </Field>
            </ConfirmDialog>

            <ConfirmDialog
              open={cancelOpen}
              title="Cancel this event?"
              message="Cancelling cannot be reversed. All live registrations will be cancelled and people will be notified."
              confirmLabel="Cancel event"
              onCancel={() => setCancelOpen(false)}
              onConfirm={() => void handleCancelEvent()}
            >
              <Field id="cancel-reason" label="Reason">
                <TextInput
                  id="cancel-reason"
                  value={cancelReason}
                  onInput={(e) => setCancelReason((e.currentTarget as HTMLInputElement).value)}
                />
              </Field>
            </ConfirmDialog>

            <ConfirmDialog
              open={hideOpen}
              title={status === 'hidden' ? 'Unhide event?' : 'Hide event?'}
              message={
                status === 'hidden'
                  ? 'Restoring gives unpaid registrations a fresh full payment hold.'
                  : 'Hiding closes registration and pauses reminders and payment holds.'
              }
              confirmLabel={status === 'hidden' ? 'Unhide event' : 'Hide event'}
              danger={status !== 'hidden'}
              onCancel={() => setHideOpen(false)}
              onConfirm={() => void handleToggleHide()}
            >
              {status !== 'hidden' && (
                <Field id="hide-reason" label="Reason (shown to unit leaders)" required>
                  <TextInput
                    id="hide-reason"
                    value={hideReason}
                    onInput={(e) => setHideReason((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
              )}
            </ConfirmDialog>
          </>
        )}
      </div>
    </div>
  );
}