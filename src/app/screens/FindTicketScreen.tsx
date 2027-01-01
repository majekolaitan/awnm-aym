import { useState } from 'preact/hooks';
import { formatDateTime } from '@shared/format';
import type { TicketSummary } from '@shared/types';
import { apiRequest } from '../lib/api';
import { saveTickets } from '../lib/idb';
import { RegistrationBadge } from '../components/Badge';
import { Button } from '../components/Button';
import { Field, TextInput } from '../components/Field';
import { AppHeader } from '../components/Nav';
import { Banner, ErrorState } from '../components/States';
import { TicketCard } from '../components/TicketCard';
import { Turnstile } from '../components/Turnstile';

interface FoundResponse {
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
  contactName: string;
  contactPhone: string;
  paymentRef: string;
  isGroup: boolean;
  status: TicketSummary['status'];
  feeKobo: number;
  totalDueKobo: number;
  holdExpiresAt: number | null;
  manageLinkSent: boolean;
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
}

export function FindTicketScreen() {
  const [number, setNumber] = useState('');
  const [contact, setContact] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<FoundResponse | null>(null);

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<FoundResponse>('/api/tickets/find', {
        method: 'POST',
        body: JSON.stringify({ number, contact, turnstileToken }),
      });
      setFound(res);
      if (res.attendees.length > 0) {
        await saveTickets(
          res.attendees.map((a) => ({
            submissionId: res.submissionId,
            attendeeId: a.id,
            number: a.number,
            paymentRef: res.paymentRef,
            isGroup: res.isGroup,
            eventId: res.eventId,
            familyId: '',
            code: res.code,
            slug: res.slug,
            eventTitle: res.eventTitle,
            eventStatus: res.eventStatus,
            occurrenceKey: res.occurrenceKey,
            startAt: res.startAt,
            endAt: res.endAt,
            allDay: res.allDay,
            venue: res.venue,
            town: res.town,
            unitName: res.unitName,
            attendeeName: a.name,
            gender: a.gender,
            ageGroup: a.ageGroup,
            status: res.status,
            attendeeCancelledAt: a.cancelledAt,
            feeKobo: res.feeKobo,
            totalDueKobo: res.totalDueKobo,
            holdExpiresAt: res.holdExpiresAt,
            viewToken: a.viewToken,
            isGuest: true,
            lastCheckedAt: res.checkedAt,
          })),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No ticket matched those details.');
    } finally {
      setLoading(false);
      setTurnstileToken('');
      setTurnstileResetKey((k) => k + 1);
    }
  };

  return (
    <div>
      <AppHeader backHref="/tickets" title="Find my ticket" headingLevel="h1" />
      <div class="container-form stack-4">
        {!found ? (
          <form class="stack-4" onSubmit={(e) => void handleSubmit(e)}>
            <p class="muted">
              Enter your registration number and the phone number or email used when registering.
            </p>
            <Field id="find-num" label="Registration number" required>
              <TextInput
                id="find-num"
                placeholder="AY27-7K3M9Q"
                required
                value={number}
                onInput={(e) => setNumber((e.currentTarget as HTMLInputElement).value.toUpperCase())}
              />
            </Field>
            <Field id="find-contact" label="Phone or email" required>
              <TextInput
                id="find-contact"
                required
                value={contact}
                onInput={(e) => setContact((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>
            <Turnstile onToken={setTurnstileToken} resetKey={turnstileResetKey} />
            {error && <ErrorState message={error} />}
            <Button type="submit" variant="primary" fullWidth loading={loading} loadingText="Searching...">
              Find ticket
            </Button>
          </form>
        ) : (
          <div class="stack-4">
            {found.manageLinkSent && (
              <Banner tone="info" icon="bell">
                We emailed a private link to the booking email address to manage this registration
                and upload payment proof. Check your inbox and spam folder.
              </Banner>
            )}

            {found.attendees.length === 0 ? (
              <div class="stack-2">
                <h2>{found.eventTitle}</h2>
                <p class="muted tabular">
                  {formatDateTime(found.startAt, 'Africa/Lagos', !found.allDay)}
                  {found.venue || found.town
                    ? ` · ${[found.venue, found.town].filter(Boolean).join(', ')}`
                    : ''}
                </p>
                <div class="row-wrap">
                  <span class="mono">{found.paymentRef}</span>
                  <RegistrationBadge status={found.status} />
                </div>
                <p class="muted">
                  For privacy, individual group member details are only shown through the private
                  management link.
                </p>
              </div>
            ) : (
              found.attendees.map((a) => (
                <TicketCard
                  key={a.id}
                  ticket={{
                    submissionId: found.submissionId,
                    attendeeId: a.id,
                    number: a.number,
                    paymentRef: found.paymentRef,
                    isGroup: found.isGroup,
                    eventId: found.eventId,
                    familyId: '',
                    code: found.code,
                    slug: found.slug,
                    eventTitle: found.eventTitle,
                    eventStatus: found.eventStatus,
                    occurrenceKey: found.occurrenceKey,
                    startAt: found.startAt,
                    endAt: found.endAt,
                    allDay: found.allDay,
                    venue: found.venue,
                    town: found.town,
                    unitName: found.unitName,
                    attendeeName: a.name,
                    gender: a.gender,
                    ageGroup: a.ageGroup,
                    status: found.status,
                    attendeeCancelledAt: a.cancelledAt,
                    feeKobo: found.feeKobo,
                    totalDueKobo: found.totalDueKobo,
                    holdExpiresAt: found.holdExpiresAt,
                    viewToken: a.viewToken,
                    lastCheckedAt: found.checkedAt,
                  }}
                />
              ))
            )}

            {!found.manageLinkSent &&
              (found.status === 'pending_payment' || found.status === 'proof_submitted') && (
                <Banner tone="info" icon="phone">
                  No email is on file for this booking. Use the private link saved when registering
                  to upload payment proof, or contact {found.contactName}
                  {found.contactPhone ? ` (${found.contactPhone})` : ''}.
                </Banner>
              )}
            <Button
              variant="secondary"
              fullWidth
              onClick={() => {
                setFound(null);
                setNumber('');
                setContact('');
                setError(null);
              }}
            >
              Find another ticket
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}