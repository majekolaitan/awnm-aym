import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useCallback } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { CALENDAR_EXPORT_NOTICE } from '@shared/constants';
import {
  extractEventCodeFromParam,
  formatDateTime,
  formatDualDateTime,
  formatGoogleCalendarUrl,
  formatMapsUrl,
  formatNaira,
  formatWhatsAppUrl,
  isValidHttpUrl,
} from '@shared/format';
import { isMissionAdmin } from '@shared/permissions';
import { describeRule, expand } from '@shared/recurrence';
import type { AvailabilityInfo, EventOccurrence, PublicEvent } from '@shared/types';
import { useApp } from '../context';
import { apiRequest } from '../lib/api';
import { needsIosHomeScreenForPush, subscribeToPush } from '../lib/push';
import { CategoryTag, EventStatusBadge } from '../components/Badge';
import { Button, LinkButton } from '../components/Button';
import { Icon } from '../components/Icon';
import { AppHeader } from '../components/Nav';
import { Sheet } from '../components/Sheet';
import { Banner, DetailSkeleton, ErrorState } from '../components/States';
import styles from './EventScreen.module.css';

function renderTextWithLinks(text: string): preact.ComponentChildren[] {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, i) => {
    if (/^https?:\/\//.test(part)) {
      const match = /^(.*?)([.,;:!?)}\]]*)$/.exec(part);
      const cleanUrl = match?.[1] ?? part;
      const trailing = match?.[2] ?? '';
      if (isValidHttpUrl(cleanUrl)) {
        return (
          <span key={i}>
            <a href={cleanUrl} target="_blank" rel="noopener noreferrer">
              {cleanUrl}
            </a>
            {trailing}
          </span>
        );
      }
    }
    return <span key={i}>{part}</span>;
  });
}

export function EventScreen({ slugCode }: { slugCode?: string }) {
  const {
    catalogue,
    units,
    categories,
    profile,
    followedFamilyIds,
    toggleFollow,
    showToast,
  } = useApp();

  const { url } = useLocation();
  const code = useMemo(() => extractEventCodeFromParam(slugCode || ''), [slugCode]);
  const requestedDate = useMemo(() => {
    const qIdx = url.indexOf('?');
    if (qIdx === -1) return '';
    return new URLSearchParams(url.slice(qIdx + 1)).get('d') || '';
  }, [url]);

  const [liveEvent, setLiveEvent] = useState<PublicEvent | null>(null);
  const [availability, setAvailability] = useState<AvailabilityInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [calSheetOpen, setCalSheetOpen] = useState(false);
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [remindBusy, setRemindBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const cachedSegments = useMemo(
    () => (catalogue?.events ?? []).filter((e) => e.code === code),
    [catalogue, code],
  );

  const cachedPick = useMemo(() => {
    if (cachedSegments.length === 0) return { event: null as PublicEvent | null, occurrence: null as EventOccurrence | null };
    const now = Date.now();
    const candidates: Array<{ ev: PublicEvent; occ: EventOccurrence }> = [];
    for (const seg of cachedSegments) {
      const list = expand(
        seg,
        seg.exceptions,
        Math.min(seg.startAt, now - 86400000),
        now + 185 * 86400000,
      );
      for (const occ of list) {
        candidates.push({ ev: seg, occ });
      }
    }
    candidates.sort((a, b) => a.occ.startAt - b.occ.startAt);
    if (requestedDate) {
      const byDate = candidates.find(
        (c) => c.occ.date === requestedDate || c.occ.originalDate === requestedDate,
      );
      if (byDate) return { event: byDate.ev, occurrence: byDate.occ };
    }
    const next = candidates.find((c) => c.occ.endAt >= now) ?? candidates[0];
    if (next) return { event: next.ev, occurrence: next.occ };
    return { event: cachedSegments[cachedSegments.length - 1] ?? null, occurrence: null };
  }, [cachedSegments, requestedDate]);

  const event = liveEvent ?? cachedPick.event;

  const occurrence: EventOccurrence | null = useMemo(() => {
    if (!event) return null;
    if (!liveEvent && cachedPick.occurrence) return cachedPick.occurrence;
    const now = Date.now();
    const list = expand(
      event,
      event.exceptions,
      Math.min(event.startAt, now - 86400000),
      now + 185 * 86400000,
    );
    if (requestedDate) {
      const byDate = list.find((o) => o.date === requestedDate || o.originalDate === requestedDate);
      if (byDate) return byDate;
    }
    return list.find((o) => o.endAt >= now) ?? list[0] ?? null;
  }, [event, liveEvent, cachedPick.occurrence, requestedDate]);

  const loadEvent = useCallback(async (code: string, requestedDate?: string) => {
    let cancelled = false;
    setLiveEvent(null);
    setAvailability(null);
    setLoadError(null);
    void (async () => {
      try {
        const params = new URLSearchParams();
        if (requestedDate) params.set('d', requestedDate);
        const qs = params.toString() ? `?${params.toString()}` : '';
        const res = await apiRequest<{
          event: PublicEvent;
          availability: AvailabilityInfo;
        }>(`/api/events/${encodeURIComponent(code)}${qs}`);
        if (!cancelled) {
          setLiveEvent(res.event);
          setAvailability(res.availability);
          setLoadError(null);
        }
      } catch (err) {
        if (!cancelled && cachedSegments.length === 0) {
          setLoadError(err instanceof Error ? err.message : 'Event not found.');
        }
      }
    })();
  }, [code, requestedDate, reloadTick]);

  useEffect(() => {
    if (!code) return;
    void loadEvent(code, requestedDate);
  }, [code, requestedDate, loadEvent]);

  const category = categories.find((c) => c.id === event?.categoryId);
  const unit = units.find((u) => u.id === event?.unitId);
  const isFollowing = event ? followedFamilyIds.has(event.familyId) : false;
  const isAdmin = profile ? isMissionAdmin(profile.assignments, profile.isSuperAdmin) : false;

  const handleRemind = async () => {
    if (!event) return;
    setRemindBusy(true);
    try {
      const iosInstallRequired = !isFollowing && needsIosHomeScreenForPush();
      let pushResult: Awaited<ReturnType<typeof subscribeToPush>> | null = null;

      if (!isFollowing && !iosInstallRequired) {
        pushResult = await subscribeToPush();
      }

      if (!isFollowing && !profile && (iosInstallRequired || !pushResult?.ok)) {
        showToast(
          iosInstallRequired
            ? 'On iPhone or iPad, tap Share then Add to Home Screen to turn on push reminders.'
            : pushResult && !pushResult.ok
              ? pushResult.message
              : 'Could not turn on reminders right now.',
        );
        return;
      }

      const nowFollowing = await toggleFollow(event.familyId);
      if (!nowFollowing) {
        showToast('Reminders turned off.');
      } else if (iosInstallRequired) {
        showToast(
          'Saved for in-app alerts. On iPhone or iPad, tap Share then Add to Home Screen for push reminders.',
          'info',
        );
      } else if (pushResult && !pushResult.ok) {
        showToast(`Saved for in-app alerts. ${pushResult.message}`, 'warn');
      } else {
        showToast('Reminders turned on.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update reminder.', 'danger');
    } finally {
      setRemindBusy(false);
    }
  };

  const handleShare = async () => {
    if (!event || !occurrence) return;
    const url = window.location.href;
    const text = `${occurrence.title} — ${formatDateTime(occurrence.startAt, 'Africa/Lagos', !occurrence.allDay)}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: occurrence.title, text, url });
        return;
      } catch {
        // User cancelled or unsupported
      }
    }
    setShareSheetOpen(true);
  };

  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Link copied.');
      setShareSheetOpen(false);
    } catch {
      showToast('Could not copy link.', 'danger');
    }
  };

  const mapsUrl = occurrence
    ? formatMapsUrl(occurrence.venue, occurrence.street, occurrence.town, occurrence.state)
    : '';
  const locText = occurrence
    ? occurrence.onlineOnly
      ? 'Online'
      : [occurrence.venue, occurrence.street, occurrence.town, occurrence.state]
          .filter(Boolean)
          .join(', ')
    : '';

  const regBarRef = useRef<HTMLDivElement | null>(null);
  const showRegBar = Boolean(
    event && occurrence && event.registration.enabled && !occurrence.cancelled,
  );

  useEffect(() => {
    if (!showRegBar || !regBarRef.current) {
      document.documentElement.style.removeProperty('--sticky-bar-h');
      return;
    }
    const el = regBarRef.current;
    const syncHeight = () => {
      document.documentElement.style.setProperty('--sticky-bar-h', `${el.offsetHeight}px`);
    };
    syncHeight();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncHeight) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      document.documentElement.style.removeProperty('--sticky-bar-h');
    };
  }, [showRegBar]);

  return (
    <div class={`${styles.page} ${showRegBar ? styles.pageWithRegBar : ''}`}>
      <AppHeader
        backHref="/"
        rightAction={
          event && (
            <Button variant="quiet" compact onClick={() => void handleShare()} aria-label="Share event">
              <Icon name="share" size={20} />
              <span>Share</span>
            </Button>
          )
        }
      />

      <div class="container-reading stack-4">
        {loadError ? (
          <ErrorState message={loadError} onRetry={() => setReloadTick((n) => n + 1)} />
        ) : !event || !occurrence ? (
          <DetailSkeleton />
        ) : (
          <>
            {event.flyerKey && (
              <div class={styles.flyerBox}>
                <img
                  src={`/api/files/${encodeURIComponent(event.flyerKey)}`}
                  alt={`Flyer for ${occurrence.title}`}
                  class={styles.flyerImg}
                  loading="lazy"
                />
              </div>
            )}

            <div class="stack-2">
              <div class="row-wrap">
                {category && <CategoryTag name={category.name} colour={category.colour} />}
                {(occurrence.cancelled || event.status !== 'published') && (
                  <EventStatusBadge status={occurrence.cancelled ? 'cancelled' : event.status} />
                )}
              </div>
              <h1 class={styles.title}>{occurrence.title}</h1>
              {occurrence.cancelledReason && (
                <Banner tone="warn" icon="alertTriangle">
                  {occurrence.cancelledReason}
                </Banner>
              )}
            </div>

            <div class={styles.metaList}>
              <div class={styles.metaLine}>
                <Icon name="calendar" size={20} />
                <div>
                  <div class="tabular">
                    <strong>
                      {formatDualDateTime(
                        occurrence.startAt,
                        occurrence.endAt,
                        occurrence.allDay,
                        occurrence.timezone,
                      )}
                    </strong>
                  </div>
                  {event.recurrence && (
                    <div class="muted">{describeRule(event.recurrence, event.startAt)}</div>
                  )}
                </div>
              </div>

              <div class={styles.metaLine}>
                <Icon name="mapPin" size={20} />
                <div>
                  <div>{locText}</div>
                  {!occurrence.onlineOnly && (
                    <a href={mapsUrl} target="_blank" rel="noopener noreferrer">
                      Open in Maps
                    </a>
                  )}
                  {occurrence.onlineLink && isValidHttpUrl(occurrence.onlineLink) && (
                    <div>
                      <a href={occurrence.onlineLink} target="_blank" rel="noopener noreferrer">
                        Join online
                      </a>
                    </div>
                  )}
                </div>
              </div>

              {unit && (
                <div class={styles.metaLine}>
                  <Icon name="briefcase" size={20} />
                  <span>Organised by {unit.name}</span>
                </div>
              )}
            </div>

            <div class={styles.actionRow}>
              <Button
                variant={isFollowing ? 'primary' : 'secondary'}
                loading={remindBusy}
                onClick={() => void handleRemind()}
              >
                <Icon name="bell" size={18} />
                <span>{isFollowing ? 'Reminding you' : 'Remind me'}</span>
              </Button>
              <Button variant="secondary" onClick={() => setCalSheetOpen(true)}>
                <Icon name="calendar" size={18} />
                <span>Add to calendar</span>
              </Button>
              {isAdmin && (
                <LinkButton
                  href={`/manage/events/${encodeURIComponent(event.id)}`}
                  variant="quiet"
                  compact
                >
                  <Icon name="shield" size={18} />
                  <span>Manage / Hide</span>
                </LinkButton>
              )}
            </div>

            {occurrence.description && (
              <section class="stack-2">
                <h2>About this event</h2>
                <p class={styles.description}>{renderTextWithLinks(occurrence.description)}</p>
              </section>
            )}

            <section class={styles.contactBox}>
              <h2>Contact</h2>
              <div>
                <strong>{occurrence.contactName}</strong>
                {occurrence.contactPhone && (
                  <div class="muted tabular">{occurrence.contactPhone}</div>
                )}
              </div>
              <div class={styles.actionRow}>
                <LinkButton href={`tel:${occurrence.contactPhone}`} variant="secondary" compact>
                  <Icon name="phone" size={16} />
                  <span>Call</span>
                </LinkButton>
                <LinkButton
                  href={formatWhatsAppUrl(
                    occurrence.contactPhone,
                    `Hello, I have a question about ${occurrence.title}.`,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="secondary"
                  compact
                >
                  <span>WhatsApp</span>
                </LinkButton>
              </div>
            </section>
          </>
        )}
      </div>

      {showRegBar && event && occurrence && (
        <div ref={regBarRef} class={styles.regBar}>
          <div class={styles.regInfo}>
            <div class={`${styles.regPrice} tabular`}>
              {formatNaira(event.registration.feeKobo)}
            </div>
            <div class={styles.regMeta}>
              {event.registration.eligibility === 'public'
                ? 'Open to everyone'
                : event.registration.eligibility === 'members'
                  ? 'Members only'
                  : 'Leaders only'}
              {availability
                ? !availability.isOpen
                  ? ` · ${availability.closedReason || 'Closed'}`
                  : availability.placesLeft !== null
                    ? ` · ${availability.placesLeft} places left`
                    : ' · Unlimited places'
                : ''}
              {availability?.isOpen && availability.closesAt
                ? ` · Closes ${formatDateTime(availability.closesAt)}`
                : ''}
            </div>
          </div>
          <div class={styles.regAction}>
            {availability && !availability.isOpen ? (
              <Button variant="secondary" disabled>
                Closed
              </Button>
            ) : (
              <LinkButton
                href={`/register/${event.code}?occ=${encodeURIComponent(occurrence.occurrenceKey)}&eventId=${encodeURIComponent(event.id)}`}
                variant="primary"
              >
                Register
              </LinkButton>
            )}
          </div>
        </div>
      )}

      <Sheet
        open={calSheetOpen}
        title="Add to calendar"
        onClose={() => setCalSheetOpen(false)}
      >
        {event && occurrence && (
          <div class="stack-3">
            <p class="muted">{CALENDAR_EXPORT_NOTICE}</p>
            <LinkButton
              href={`/api/events/${encodeURIComponent(event.code)}/calendar.ics?occ=${encodeURIComponent(occurrence.occurrenceKey)}`}
              download
              variant="secondary"
              fullWidth
            >
              Apple, Outlook &amp; others — this date (.ics)
            </LinkButton>
            {event.recurrence && (
              <LinkButton
                href={`/api/events/${encodeURIComponent(event.code)}/calendar.ics?occ=all`}
                download
                variant="secondary"
                fullWidth
              >
                Apple, Outlook &amp; others — whole series (.ics)
              </LinkButton>
            )}
            <LinkButton
              href={formatGoogleCalendarUrl({
                title: occurrence.title,
                startAt: occurrence.startAt,
                endAt: occurrence.endAt,
                allDay: occurrence.allDay,
                details: occurrence.description,
                location: locText,
              })}
              target="_blank"
              rel="noopener noreferrer"
              variant="secondary"
              fullWidth
            >
              Google Calendar (this date)
            </LinkButton>
          </div>
        )}
      </Sheet>

      <Sheet open={shareSheetOpen} title="Share event" onClose={() => setShareSheetOpen(false)}>
        {occurrence && (
          <div class="stack-3">
            <LinkButton
              href={formatWhatsAppUrl(
                '',
                `${occurrence.title}\n${formatDateTime(occurrence.startAt, 'Africa/Lagos', !occurrence.allDay)}\n${locText}\n${window.location.href}`,
              )}
              target="_blank"
              rel="noopener noreferrer"
              variant="primary"
              fullWidth
            >
              Share on WhatsApp
            </LinkButton>
            <Button variant="secondary" fullWidth onClick={() => void copyShareLink()}>
              <Icon name="copy" size={18} />
              <span>Copy link</span>
            </Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
