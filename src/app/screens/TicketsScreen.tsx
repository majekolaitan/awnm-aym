import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { formatDateTime } from '@shared/format';
import type { TicketSummary } from '@shared/types';
import { useApp } from '../context';
import { apiRequest } from '../lib/api';
import { getSavedTickets, saveTickets } from '../lib/idb';
import { RegistrationBadge } from '../components/Badge';
import { LinkButton } from '../components/Button';
import { AppHeader } from '../components/Nav';
import { Banner, EmptyState, ListSkeleton } from '../components/States';
import { TicketCard } from '../components/TicketCard';
import groupStyles from '../components/TicketGroup.module.css';

interface LiveTicketResponse {
  eventTitle: string;
  eventStatus: TicketSummary['eventStatus'];
  startAt: number;
  endAt: number;
  allDay: boolean;
  venue: string;
  town: string;
  unitName: string;
  status: TicketSummary['status'];
  feeKobo: number;
  totalDueKobo: number;
  holdExpiresAt: number | null;
  attendees: Array<{
    id: string;
    name: string;
    cancelledAt: number | null;
    viewToken: string;
  }>;
  checkedAt: number;
}

async function refreshTicketByToken(ticket: TicketSummary): Promise<TicketSummary | null> {
  if (!ticket.viewToken) return null;
  const live = await apiRequest<LiveTicketResponse>(
    `/api/tickets/${encodeURIComponent(ticket.viewToken)}`,
  );
  const att = live.attendees.find((a) => a.id === ticket.attendeeId);
  if (!att) return null;

  return {
    ...ticket,
    eventTitle: live.eventTitle,
    eventStatus: live.eventStatus,
    startAt: live.startAt,
    endAt: live.endAt,
    allDay: live.allDay,
    venue: live.venue,
    town: live.town,
    unitName: live.unitName,
    attendeeName: att.name,
    status: live.status,
    attendeeCancelledAt: att.cancelledAt,
    feeKobo: live.feeKobo,
    totalDueKobo: live.totalDueKobo,
    holdExpiresAt: live.holdExpiresAt,
    viewToken: att.viewToken,
    lastCheckedAt: live.checkedAt,
  };
}

export function TicketsScreen() {
  const { route } = useLocation();
  const { profile, authLoading } = useApp();
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshFailed, setRefreshFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const local = await getSavedTickets();
      if (cancelled) return;

      if (local.length > 0) {
        setTickets([...local].sort((a, b) => b.startAt - a.startAt));
        setLoading(false);
      }

      if (authLoading) return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setLoading(false);
        return;
      }

      const merged = new Map<string, TicketSummary>();
      for (const t of local) merged.set(t.attendeeId, t);
      const refreshedIds = new Set<string>();

      if (profile) {
        try {
          const res = await apiRequest<{ tickets: TicketSummary[] }>('/api/me/tickets');
          if (cancelled) return;
          await saveTickets(res.tickets);
          for (const t of res.tickets) {
            merged.set(t.attendeeId, t);
            refreshedIds.add(t.attendeeId);
          }
          setRefreshFailed(false);
        } catch {
          setRefreshFailed(true);
        }
      }

      const toRefresh = local.filter(
        (t) => !refreshedIds.has(t.attendeeId) && Boolean(t.viewToken),
      );
      if (toRefresh.length > 0) {
        const results = await Promise.allSettled(
          toRefresh.map((t) => refreshTicketByToken(t)),
        );
        if (cancelled) return;

        const updatedTickets: TicketSummary[] = [];
        for (const res of results) {
          if (res.status === 'fulfilled' && res.value) {
            updatedTickets.push(res.value);
            merged.set(res.value.attendeeId, res.value);
          }
        }
        if (updatedTickets.length > 0) {
          await saveTickets(updatedTickets);
        }
      }

      if (!cancelled) {
        setTickets(Array.from(merged.values()).sort((a, b) => b.startAt - a.startAt));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [profile, authLoading]);

  const groups = (() => {
    const map = new Map<string, TicketSummary[]>();
    for (const t of tickets) {
      const list = map.get(t.submissionId) ?? [];
      list.push(t);
      map.set(t.submissionId, list);
    }
    return Array.from(map.values());
  })();

  return (
    <div>
      <AppHeader
        title="Tickets"
        headingLevel="h1"
        rightAction={
          <LinkButton href="/find-ticket" variant="quiet" compact>
            Find my ticket
          </LinkButton>
        }
      />

      {refreshFailed && tickets.length > 0 && (
        <Banner tone="warn" icon="wifiOff">
          Could not refresh live status. Showing saved copy.
        </Banner>
      )}

      <div class="container-reading stack-4">
        {loading ? (
          <ListSkeleton count={2} />
        ) : tickets.length === 0 ? (
          <EmptyState
            icon="ticket"
            message="No tickets saved on this device yet."
            actionLabel="Find my ticket"
            onAction={() => route('/find-ticket')}
          />
        ) : (
          groups.map((items) => {
            const first = items[0]!;
            const showManage =
              Boolean(first.manageToken) &&
              first.status !== 'cancelled' &&
              first.status !== 'expired' &&
              (first.status !== 'confirmed' || Date.now() < first.startAt);
            const manageBtn = showManage ? (
              <LinkButton
                href={`/m/${first.manageToken}`}
                variant={first.status === 'confirmed' ? 'secondary' : 'primary'}
                fullWidth
              >
                {first.status === 'confirmed'
                  ? 'Manage registration'
                  : 'Upload proof or manage'}
              </LinkButton>
            ) : null;

            if (items.length === 1) {
              return (
                <div key={first.submissionId} class="stack-2">
                  <TicketCard ticket={first} />
                  {manageBtn}
                </div>
              );
            }

            return (
              <section key={first.submissionId} class={groupStyles.groupCard}>
                <div class={groupStyles.groupHead}>
                  <div>
                    <h2 class={groupStyles.groupTitle}>{first.eventTitle}</h2>
                    <div class={`${groupStyles.groupMeta} tabular`}>
                      {formatDateTime(first.startAt, 'Africa/Lagos', !first.allDay)}
                    </div>
                    <div class={groupStyles.groupMeta}>
                      <span class="mono">{first.paymentRef}</span> · {items.length} tickets
                    </div>
                  </div>
                  <RegistrationBadge status={first.status} />
                </div>

                {manageBtn}

                <div class="stack-2">
                  {items.map((t) => (
                    <details
                      key={t.attendeeId}
                      open={items.length <= 3}
                      class={groupStyles.itemDetails}
                    >
                      <summary class={groupStyles.itemSummary}>
                        <span>{t.attendeeName}</span>
                        <span class={`mono ${groupStyles.groupMeta}`}>{t.number}</span>
                        {t.attendeeCancelledAt && <RegistrationBadge status="cancelled" />}
                      </summary>
                      <div class={groupStyles.itemBody}>
                        <TicketCard ticket={t} />
                      </div>
                    </details>
                  ))}
                </div>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}