import { formatWhatsAppUrl } from '@shared/format';
import type { PublicEvent, TicketSummary } from '@shared/types';
import { useState } from 'preact/hooks';
import { Button, LinkButton } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { AppHeader } from '../../components/Nav';
import { PaymentPanel } from '../../components/PaymentPanel';
import { Banner } from '../../components/States';
import { TicketCard } from '../../components/TicketCard';
import { useApp } from '../../context';
import type { OccurrenceDisplay, RegResult } from './types';

interface Props {
  event: PublicEvent;
  occ: OccurrenceDisplay;
  result: RegResult;
  tickets: ReadonlyArray<TicketSummary>;
}

export function RegistrationSuccess({ event, occ, result, tickets }: Props) {
  const privateUrl = `${window.location.origin}/m/${result.manageToken}`;
  const { showToast } = useApp();
  const [copied, setCopied] = useState(false);

  const copyPrivateLink = async () => {
    try {
      await navigator.clipboard.writeText(privateUrl);
      setCopied(true);
      showToast('Private link copied.');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      showToast('Could not copy link.', 'danger');
    }
  };

  return (
    <div>
      <AppHeader
        backHref={`/e/${event.slug}-${event.code}`}
        title="Registration saved"
        headingLevel="h1"
      />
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
          <LinkButton href={`/m/${result.manageToken}`} variant="primary" fullWidth>
            {result.status === 'pending_payment'
              ? 'Upload payment proof'
              : 'Manage registration'}
          </LinkButton>
          <LinkButton
            href={formatWhatsAppUrl(
              '',
              `My ticket link for ${occ.title} (${result.paymentRef}): ${privateUrl}`,
            )}
            target="_blank"
            rel="noopener noreferrer"
            variant="secondary"
            fullWidth
          >
            Save private link to WhatsApp
          </LinkButton>
        </div>

        <p class="muted">
          Tip: Tap <strong>Save as image</strong> on each ticket so you can open it without internet.
        </p>

        <Button variant="secondary" fullWidth onClick={() => void copyPrivateLink()}>
          <Icon name={copied ? 'check' : 'copy'} size={18} />
          <span>{copied ? 'Private link copied' : 'Copy private link'}</span>
        </Button>

        {tickets.map((ticket) => (
          <TicketCard key={ticket.attendeeId} ticket={ticket} />
        ))}
      </div>
    </div>
  );
}
