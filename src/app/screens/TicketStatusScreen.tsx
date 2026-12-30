import { useEffect, useState } from 'preact/hooks';
import type { TicketSummary } from '@shared/types';
import { apiRequest } from '../lib/api';
import { AppHeader } from '../components/Nav';
import { DetailSkeleton, ErrorState } from '../components/States';
import { TicketCard } from '../components/TicketCard';

export function TicketStatusScreen({ token }: { token?: string }) {
  const [data, setData] = useState<{
    submissionId: string;
    eventId: string;
    code: string;
    slug: string;
    eventTitle: string;
    eventStatus: TicketSummary['eventStatus'];
    occurrenceKey: string;
    startAt: number;
    endAt: number;
    allDay: boolean;
    venue: string;
    town: string;
    unitName: string;
    paymentRef: string;
    isGroup: boolean;
    status: TicketSummary['status'];
    feeKobo: number;
    totalDueKobo: number;
    holdExpiresAt: number | null;
    attendees: Array<{
      id: string;
      number: string;
      name: string;
      gender: TicketSummary['gender'];
      ageGroup: TicketSummary['ageGroup'];
      cancelledAt: number | null;
      viewToken: string;
    }>;
    checkedAt: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    void (async () => {
      try {
        const res = await apiRequest<NonNullable<typeof data>>(
          `/api/tickets/${encodeURIComponent(token)}`,
        );
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Ticket not found.');
      }
    })();
  }, [token]);

  return (
    <div>
      <AppHeader backHref="/" title="Ticket status" />
      <div class="container-reading stack-4">
        {error ? (
          <ErrorState message={error} />
        ) : !data ? (
          <DetailSkeleton />
        ) : (
          data.attendees.map((a) => (
            <TicketCard
              key={a.id}
              showActions={false}
              ticket={{
                submissionId: data.submissionId,
                attendeeId: a.id,
                number: a.number,
                paymentRef: data.paymentRef,
                isGroup: data.isGroup,
                eventId: data.eventId,
                familyId: '',
                code: data.code,
                slug: data.slug,
                eventTitle: data.eventTitle,
                eventStatus: data.eventStatus,
                occurrenceKey: data.occurrenceKey,
                startAt: data.startAt,
                endAt: data.endAt,
                allDay: data.allDay,
                venue: data.venue,
                town: data.town,
                unitName: data.unitName,
                attendeeName: a.name,
                gender: a.gender,
                ageGroup: a.ageGroup,
                status: data.status,
                attendeeCancelledAt: a.cancelledAt,
                feeKobo: data.feeKobo,
                totalDueKobo: data.totalDueKobo,
                holdExpiresAt: data.holdExpiresAt,
                viewToken: a.viewToken,
                lastCheckedAt: data.checkedAt,
              }}
            />
          ))
        )}
      </div>
    </div>
  );
}
