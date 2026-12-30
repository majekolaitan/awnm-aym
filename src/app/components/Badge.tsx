import { catDataAttr } from '@shared/format';
import type { EventStatus, RegistrationStatus } from '@shared/types';
import { Icon, type IconName } from './Icon';
import styles from './Badge.module.css';

const REG_META: Record<RegistrationStatus, { label: string; tone: string; icon: IconName }> = {
  confirmed: { label: 'Confirmed', tone: 'ok', icon: 'checkCircle' },
  pending_payment: { label: 'Pending payment', tone: 'warn', icon: 'clock' },
  proof_submitted: { label: 'Proof submitted', tone: 'info', icon: 'fileCheck' },
  expired: { label: 'Expired', tone: 'neutral', icon: 'timerOff' },
  cancelled: { label: 'Cancelled', tone: 'danger', icon: 'xCircle' },
};

const EVENT_META: Record<EventStatus, { label: string; tone: string; icon: IconName }> = {
  published: { label: 'Published', tone: 'ok', icon: 'checkCircle' },
  draft: { label: 'Draft', tone: 'neutral', icon: 'pencil' },
  cancelled: { label: 'Cancelled', tone: 'danger', icon: 'xCircle' },
  hidden: { label: 'Hidden', tone: 'neutral', icon: 'eyeOff' },
};

export function RegistrationBadge({ status }: { status: RegistrationStatus }) {
  const m = REG_META[status];
  return (
    <span class={`${styles.badge} ${styles[m.tone]}`}>
      <Icon name={m.icon} size={14} />
      <span>{m.label}</span>
    </span>
  );
}

export function EventStatusBadge({ status }: { status: EventStatus }) {
  const m = EVENT_META[status];
  return (
    <span class={`${styles.badge} ${styles[m.tone]}`}>
      <Icon name={m.icon} size={14} />
      <span>{m.label}</span>
    </span>
  );
}

export function CategoryTag({ name, colour }: { name: string; colour: string }) {
  return (
    <span class={styles.catTag} data-cat={catDataAttr(colour)}>
      <span class={styles.catDot} aria-hidden="true" />
      <span>{name}</span>
    </span>
  );
}
