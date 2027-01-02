import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { findClashes } from '@shared/clashes';
import { formatLocalDateTimeInput, parseLocalDateTimeInput } from '@shared/format';
import { isMissionAdmin } from '@shared/permissions';
import { expand, getAllDayBounds } from '@shared/recurrence';
import type { ClashSummary, ManagedEvent } from '@shared/types';
import { useApp } from '../../../context';
import { ApiError, apiRequest } from '../../../lib/api';
import { compressFlyer } from '../../../lib/images';
import {
  buildClashCandidate,
  buildEventPayload,
  computeSeriesScopePatch,
  createInitialFormState,
  FIELD_ERROR_FOCUS_MAP,
  managedEventToFormState,
  type EventFormState,
  type SeriesEditScope,
  type UnitOption,
  type UpdateForm,
} from './types';

function focusFirstFieldError(fields: Record<string, string>) {
  const firstKey = Object.keys(fields)[0];
  if (!firstKey) return;
  const elId = FIELD_ERROR_FOCUS_MAP[firstKey] || firstKey;
  const el = document.getElementById(elId);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus();
  }
}

export function useEventEditor(id?: string) {
  const { route } = useLocation();
  const isNew = !id || id === 'new';
  const { catalogue, categories, profile, refreshCatalogue, showToast } = useApp();

  const [loading, setLoading] = useState(!isNew);
  const [loadedEvent, setLoadedEvent] = useState<ManagedEvent | null>(null);
  const [unitOptions, setUnitOptions] = useState<UnitOption[]>([]);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [status, setStatus] = useState<ManagedEvent['status']>('draft');
  const [preHideStatus, setPreHideStatus] = useState<ManagedEvent['preHideStatus']>(null);
  const [originalIsSeries, setOriginalIsSeries] = useState(false);
  const [savingTarget, setSavingTarget] = useState<'draft' | 'published' | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  // Series editing scope ("This occurrence only" / "This and following")
  const [seriesScope, setSeriesScope] = useState<SeriesEditScope>('whole');
  const [targetOccKey, setTargetOccKey] = useState('');
  const [occCancelOpen, setOccCancelOpen] = useState(false);
  const [occCancelReason, setOccCancelReason] = useState('');

  // Clash / destructive dialog state
  const [clashSummary, setClashSummary] = useState<ClashSummary | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [hideOpen, setHideOpen] = useState(false);
  const [hideReason, setHideReason] = useState('');

  const clashRef = useRef<HTMLElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const [clashSeq, setClashSeq] = useState(0);
  const [errorSeq, setErrorSeq] = useState(0);

  const [form, setForm] = useState<EventFormState>(() => createInitialFormState());
  const [uploadingFlyer, setUploadingFlyer] = useState(false);

  useEffect(() => {
    if (!clashSummary || !clashRef.current) return;
    clashRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    clashRef.current.focus();
  }, [clashSummary, clashSeq]);

  useEffect(() => {
    if (!error || !errorRef.current) return;
    errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    errorRef.current.focus();
  }, [error, errorSeq]);

  const handleChangeDate = () => {
    setClashSummary(null);
    window.setTimeout(() => {
      const el = document.getElementById('ev-start');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();
      }
    }, 0);
  };

  const updateForm: UpdateForm = (patch) => {
    setIsDirty(true);
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const clearScheduleFieldErrors = () => {
    setFieldErrors((prev) => {
      if (!prev['startAt'] && !prev['endAt']) return prev;
      const next = { ...prev };
      delete next['startAt'];
      delete next['endAt'];
      return next;
    });
  };

  const upcomingOccurrences = useMemo(() => {
    if (!loadedEvent || !loadedEvent.recurrence) return [];
    return expand(loadedEvent, loadedEvent.exceptions, Date.now(), Date.now() + 185 * 86400000);
  }, [loadedEvent]);

  const handleScopeChange = (nextScope: SeriesEditScope) => {
    setSeriesScope(nextScope);
    clearScheduleFieldErrors();
    if (loadedEvent) {
      updateForm(computeSeriesScopePatch(nextScope, targetOccKey, loadedEvent, upcomingOccurrences));
    }
  };

  const handleTargetOccChange = (nextOccKey: string) => {
    setTargetOccKey(nextOccKey);
    clearScheduleFieldErrors();
    if (loadedEvent) {
      updateForm(computeSeriesScopePatch(seriesScope, nextOccKey, loadedEvent, upcomingOccurrences));
    }
  };

  const handleUnitChange = (nextUnitId: string) => {
    const u = unitOptions.find((x) => x.id === nextUnitId);
    if (isNew && u?.bank) {
      updateForm({
        unitId: nextUnitId,
        bankName: u.bank.bankName,
        accountName: u.bank.accountName,
        accountNumber: u.bank.accountNumber,
      });
    } else {
      updateForm({ unitId: nextUnitId });
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        const ov = await apiRequest<{ units: UnitOption[] }>('/api/manage/overview');
        setUnitOptions(ov.units);
        if (isNew && ov.units[0]) {
          const first = ov.units[0];
          setForm((prev) => ({
            ...prev,
            unitId: first.id,
            ...(first.bank
              ? {
                  bankName: first.bank.bankName,
                  accountName: first.bank.accountName,
                  accountNumber: first.bank.accountNumber,
                }
              : {}),
          }));
        }
        if (!isNew && id) {
          const res = await apiRequest<{ event: ManagedEvent }>(
            `/api/manage/events/${encodeURIComponent(id)}`,
          );
          const ev = res.event;
          setLoadedEvent(ev);
          setVersion(ev.version);
          setStatus(ev.status);
          setPreHideStatus(ev.preHideStatus);
          setOriginalIsSeries(ev.recurrence !== null);
          setForm(managedEventToFormState(ev));
          if (ev.recurrence) {
            const upcomingOccs = expand(ev, ev.exceptions, Date.now(), Date.now() + 185 * 86400000);
            setTargetOccKey(upcomingOccs[0]?.occurrenceKey ?? formatLocalDateTimeInput(ev.startAt));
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
      const fd = new FormData();
      fd.set('flyer', compressed, 'flyer.jpg');
      const res = await apiRequest<{ key: string }>('/api/manage/flyer', {
        method: 'POST',
        body: fd,
      });
      updateForm({ flyerKey: res.key });
      showToast('Flyer uploaded.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not upload flyer.', 'danger');
    } finally {
      setUploadingFlyer(false);
    }
  };

  const submitSave = async (targetStatus: 'draft' | 'published', overrideClash = false) => {
    setError(null);
    setFieldErrors({});
    const built = buildEventPayload(form, targetStatus, overrideClash, version);
    if (!built.ok) {
      setFieldErrors(built.fields);
      setError(built.message);
      setErrorSeq((n) => n + 1);
      window.setTimeout(() => focusFirstFieldError(built.fields), 0);
      return;
    }
    const payload = built.payload;

    // Run client-side clash detection against a fresh catalogue snapshot before publishing
    if (targetStatus === 'published' && !overrideClash) {
      const fresh = (await refreshCatalogue(true)) ?? catalogue;
      if (fresh) {
        const candidate = buildClashCandidate(id, payload);
        if (!isNew && status === 'published' && originalIsSeries && seriesScope === 'single') {
          candidate.recurrence = null;
        }
        const clashes = findClashes({
          candidate,
          existingEvents: fresh.events,
          units: fresh.units,
          fromMs: Math.min(Date.now(), payload.startAt),
        });
        if (clashes.direct.length > 0 || clashes.below.length > 0) {
          setClashSummary(clashes);
          setClashSeq((n) => n + 1);
          return;
        }
      }
    }

    setSaving(true);
    setSavingTarget(targetStatus);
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
          setErrorSeq((n) => n + 1);
          setSaving(false);
          return;
        }
        if (!loadedEvent) {
          setError('Event data is still loading. Try again.');
          setErrorSeq((n) => n + 1);
          setSaving(false);
          return;
        }
        const baseStartMs = parseLocalDateTimeInput(targetOccKey);
        const baseDurationMs = Math.max(60 * 1000, loadedEvent.endAt - loadedEvent.startAt);
        const baseRawEndMs = baseStartMs !== null ? baseStartMs + baseDurationMs : null;
        const baseBounds =
          baseStartMs !== null && baseRawEndMs !== null && loadedEvent.allDay
            ? getAllDayBounds(baseStartMs, baseRawEndMs)
            : { startAt: baseStartMs, endAt: baseRawEndMs };

        const allDayChanged = payload.allDay !== loadedEvent.allDay;
        const onlineOnlyChanged = payload.onlineOnly !== loadedEvent.onlineOnly;
        const nextVenue = payload.onlineOnly ? '' : payload.venue;
        const nextTown = payload.onlineOnly ? '' : payload.town;
        const nextStreet = payload.onlineOnly ? '' : payload.street;

        await apiRequest(`/api/manage/events/${encodeURIComponent(id!)}/exceptions`, {
          method: 'PUT',
          body: JSON.stringify({
            occurrenceKey: targetOccKey,
            cancelled: false,
            reason: null,
            startAt:
              allDayChanged || payload.startAt !== baseBounds.startAt
                ? payload.startAt
                : null,
            endAt:
              allDayChanged || payload.endAt !== baseBounds.endAt
                ? payload.endAt
                : null,
            allDay: allDayChanged ? payload.allDay : null,
            venue:
              onlineOnlyChanged || nextVenue !== loadedEvent.venue
                ? nextVenue
                : null,
            town:
              onlineOnlyChanged || nextTown !== loadedEvent.town
                ? nextTown
                : null,
            street:
              onlineOnlyChanged || nextStreet !== loadedEvent.street
                ? nextStreet
                : null,
            state: payload.state !== loadedEvent.state ? payload.state : null,
            onlineOnly: onlineOnlyChanged ? payload.onlineOnly : null,
            onlineLink:
              payload.onlineLink !== loadedEvent.onlineLink
                ? payload.onlineLink
                : null,
            title: payload.title !== loadedEvent.title ? payload.title : null,
            description:
              payload.description !== loadedEvent.description
                ? payload.description
                : null,
            clashOverride: overrideClash,
          }),
        });
        showToast('Single occurrence updated.');
      } else if (status === 'published' && originalIsSeries && seriesScope === 'following') {
        if (!targetOccKey) {
          setError('Choose the starting date for this and following occurrences.');
          setErrorSeq((n) => n + 1);
          setSaving(false);
          return;
        }
        const splitDate = targetOccKey.slice(0, 10);
        const startDateKey = form.startInput.slice(0, 10);
        if (startDateKey && startDateKey < splitDate) {
          setFieldErrors({ startAt: `Must be on or after ${splitDate}.` });
          setError(`Start date for this and following occurrences must be on or after ${splitDate}.`);
          setErrorSeq((n) => n + 1);
          window.setTimeout(
            () => focusFirstFieldError({ startAt: `Must be on or after ${splitDate}.` }),
            0,
          );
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
      if (err instanceof ApiError && err.fields) {
        setFieldErrors(err.fields);
        setError(err.message);
        window.setTimeout(() => focusFirstFieldError(err.fields!), 0);
      } else {
        setError(err instanceof Error ? err.message : 'Could not save event.');
        setErrorSeq((n) => n + 1);
      }
    } finally {
      setSaving(false);
      setSavingTarget(null);
    }
  };

  const handleCancelSingleOccurrence = async () => {
    if (!id || isNew || !targetOccKey) return;
    setActionBusy(true);
    setIsDirty(false);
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
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteDraft = async () => {
    if (!id || isNew) return;
    setActionBusy(true);
    setIsDirty(false);
    try {
      await apiRequest(`/api/manage/events/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      showToast('Draft deleted.');
      setDeleteOpen(false);
      route('/manage');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete draft.', 'danger');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelEvent = async () => {
    if (!id || isNew) return;
    setActionBusy(true);
    setIsDirty(false);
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
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleHide = async () => {
    if (!id || isNew) return;
    setActionBusy(true);
    setIsDirty(false);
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
    } finally {
      setActionBusy(false);
    }
  };

  useEffect(() => {
    if (!isDirty || savingTarget) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty, savingTarget]);

  const admin = profile ? isMissionAdmin(profile.assignments, profile.isSuperAdmin) : false;
  const isPastPublished =
    !isNew &&
    status === 'published' &&
    !originalIsSeries &&
    loadedEvent !== null &&
    loadedEvent.endAt < Date.now();
  const isReadOnlyAdminView =
    !isNew &&
    !isPastPublished &&
    loadedEvent !== null &&
    !unitOptions.some((u) => u.id === loadedEvent.unitId);
  const isReadOnly = isPastPublished || isReadOnlyAdminView;

  return {
    isNew,
    loading,
    categories,
    unitOptions,
    status,
    originalIsSeries,
    admin,
    isPastPublished,
    isReadOnlyAdminView,
    isReadOnly,
    form,
    updateForm,
    uploadingFlyer,
    upcomingOccurrences,
    seriesScope,
    targetOccKey,
    clashSummary,
    setClashSummary,
    saving,
    savingTarget,
    error,
    fieldErrors,
    clashRef,
    errorRef,
    handleChangeDate,
    handleScopeChange,
    handleTargetOccChange,
    handleUnitChange,
    handleFlyerChange,
    submitSave,
    dialogs: {
      preHideStatus,
      actionBusy,
      deleteOpen,
      setDeleteOpen,
      occCancelOpen,
      setOccCancelOpen,
      occCancelReason,
      setOccCancelReason,
      cancelOpen,
      setCancelOpen,
      cancelReason,
      setCancelReason,
      hideOpen,
      setHideOpen,
      hideReason,
      setHideReason,
      handleDeleteDraft,
      handleCancelSingleOccurrence,
      handleCancelEvent,
      handleToggleHide,
    },
  };
}