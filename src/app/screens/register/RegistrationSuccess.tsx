import { formatWhatsAppUrl } from '@shared/format';
import type { PublicEvent, TicketSummary } from '@shared/types';
import { Button } from '../../components/Button';
import { AppHeader } from '../../components/Nav';
import { PaymentPanel } from '../../components/PaymentPanel';
import { Banner } from '../../components/States';
import { TicketCard } from '../../components/TicketCard';
import type { OccurrenceDisplay, RegResult } from './types';

interface Props {
  event: PublicEvent;
  occ: OccurrenceDisplay;
  result: RegResult;
  tickets: ReadonlyArray<TicketSummary>;
}

export function RegistrationSuccess({ event, occ, result, tickets }: Props) {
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
              {result.status === 'pending_payment'
                ? 'Upload payment proof'
                : 'Manage registration'}
            </Button>
          </a>
          <a
            href={formatWhatsAppUrl(
              '',
              `My ticket link for ${occ.title} (${result.paymentRef}): ${privateUrl}`,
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

        {tickets.map((ticket) => (
          <TicketCard key={ticket.attendeeId} ticket={ticket} />
        ))}
      </div>
    </div>
  );
}