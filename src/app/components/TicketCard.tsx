import { useEffect, useRef } from 'preact/hooks';
import { formatDateTime } from '@shared/format';
import type { TicketSummary } from '@shared/types';
import { downloadTicketAsImage } from '../lib/images';
import { drawQrToCanvas } from '../lib/qr';
import { RegistrationBadge } from './Badge';
import { Button } from './Button';
import { Icon } from './Icon';
import styles from './TicketCard.module.css';

export function TicketCard({
  ticket,
  showActions = true,
}: {
  ticket: TicketSummary;
  showActions?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const qrUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/t/${ticket.viewToken}`;

  useEffect(() => {
    if (canvasRef.current) {
      drawQrToCanvas(canvasRef.current, qrUrl, 192);
    }
  }, [qrUrl]);

  const unconfirmed =
    !ticket.attendeeCancelledAt &&
    (ticket.status === 'pending_payment' || ticket.status === 'proof_submitted');
  const hidden = ticket.eventStatus === 'hidden';

  return (
    <article class={styles.card}>
      <div class={styles.top}>
        <h3 class={styles.eventTitle}>{ticket.eventTitle}</h3>
        <p class={`${styles.meta} tabular`}>
          {formatDateTime(ticket.startAt, 'Africa/Lagos', !ticket.allDay)}
        </p>
        <p class={styles.meta}>{[ticket.venue, ticket.town].filter(Boolean).join(', ')}</p>
        <p class={styles.meta}>{ticket.unitName}</p>
      </div>

      <div class={styles.tear} aria-hidden="true" />

      {hidden ? (
        <div class={styles.warnBand}>Event hidden</div>
      ) : unconfirmed ? (
        <div class={styles.warnBand}>NOT YET CONFIRMED</div>
      ) : null}

      <div class={styles.bottom}>
        <div class={styles.qrWrap}>
          <canvas
            ref={canvasRef}
            class={styles.qrCanvas}
            aria-label={`QR code for ticket ${ticket.number}`}
          />
        </div>
        <div class={styles.code}>{ticket.number}</div>
        <div class={styles.holderRow}>
          <span class={styles.holderName}>{ticket.attendeeName}</span>
          <RegistrationBadge status={ticket.attendeeCancelledAt ? 'cancelled' : ticket.status} />
        </div>
        <p class={styles.checkedNote}>
          Last checked {formatDateTime(ticket.lastCheckedAt)}
        </p>
        {showActions && (
          <div class={styles.actions}>
            <Button
              variant="secondary"
              fullWidth
              onClick={() => void downloadTicketAsImage(ticket, qrUrl)}
            >
              <Icon name="download" size={18} />
              <span>Save as image</span>
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}
