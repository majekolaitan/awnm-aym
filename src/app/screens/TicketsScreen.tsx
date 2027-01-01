import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import type { TicketSummary } from '@shared/types';
import { useApp } from '../context';
import { apiRequest } from '../lib/api';
import { getSavedTickets, saveTickets } from '../lib/idb';
import { LinkButton } from '../components/Button';
import { AppHeader } from '../components/Nav';
import { EmptyState, ListSkeleton } from '../components/States';
import { TicketCard } from '../components/TicketCard';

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
        } catch {
          // Stay on saved offline tickets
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

  return (
    <div>
      <AppHeader
        title="Tickets"
        rightAction={
          <LinkButton href="/find-ticket" variant="quiet" compact>
            Find my ticket
          </LinkButton>
        }
      />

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
          tickets.map((t) => (
            <div key={t.attendeeId} class="stack-2">
              <TicketCard ticket={t} />
              {t.manageToken &&
                t.status !== 'cancelled' &&
                t.status !== 'expired' &&
                (t.status !== 'confirmed' || Date.now() < t.startAt) && (
                  <LinkButton
                    href={`/m/${t.manageToken}`}
                    variant={t.status === 'confirmed' ? 'secondary' : 'primary'}
                    fullWidth
                  >
                    {t.status === 'confirmed'
                      ? 'Manage registration'
                      : 'Upload proof or manage'}
                  </LinkButton>
                )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}