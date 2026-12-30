import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import type { TicketSummary } from '@shared/types';
import { useApp } from '../context';
import { apiRequest } from '../lib/api';
import { getSavedTickets, saveTickets } from '../lib/idb';
import { Button } from '../components/Button';
import { AppHeader } from '../components/Nav';
import { EmptyState, ListSkeleton } from '../components/States';
import { TicketCard } from '../components/TicketCard';

export function TicketsScreen() {
  const { route } = useLocation();
  const { profile } = useApp();
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      const local = await getSavedTickets();
      if (local.length > 0) {
        setTickets(local.sort((a, b) => b.startAt - a.startAt));
        setLoading(false);
      }

      if (profile) {
        try {
          const res = await apiRequest<{ tickets: TicketSummary[] }>('/api/me/tickets');
          await saveTickets(res.tickets);
          const merged = new Map<string, TicketSummary>();
          for (const t of local) merged.set(t.attendeeId, t);
          for (const t of res.tickets) merged.set(t.attendeeId, t);
          setTickets(Array.from(merged.values()).sort((a, b) => b.startAt - a.startAt));
        } catch {
          // Stay on saved offline tickets
        }
      }
      setLoading(false);
    })();
  }, [profile]);

  return (
    <div>
      <AppHeader
        title="Tickets"
        rightAction={
          <a href="/find-ticket">
            <Button variant="quiet" compact>
              Find my ticket
            </Button>
          </a>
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
              {t.manageToken && t.status !== 'confirmed' && t.status !== 'cancelled' && (
                <a href={`/m/${t.manageToken}`}>
                  <Button variant="primary" fullWidth>
                    Upload proof or manage
                  </Button>
                </a>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
