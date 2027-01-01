import { useState } from 'preact/hooks';
import { formatDateTime, formatNaira } from '@shared/format';
import type { BankAccount } from '@shared/types';
import { useApp } from '../context';
import { Button } from './Button';
import { Icon } from './Icon';
import styles from './PaymentPanel.module.css';

export function PaymentPanel({
  amountKobo,
  bank,
  paymentRef,
  holdExpiresAt,
}: {
  amountKobo: number;
  bank: BankAccount | null;
  paymentRef: string;
  holdExpiresAt: number | null;
}) {
  const [copiedField, setCopiedField] = useState<'acct' | 'ref' | null>(null);

  const { showToast } = useApp();

  const copyText = async (text: string, field: 'acct' | 'ref') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2500);
    } catch {
      showToast('Could not copy. Long-press to copy manually.', 'danger');
    }
  };

  return (
    <section class={styles.panel} aria-label="Bank transfer details">
      <div>
        <div class={styles.label}>Amount due</div>
        <div class={`${styles.amount} tabular`}>{formatNaira(amountKobo)}</div>
      </div>

      {holdExpiresAt && (
        <p class={styles.holdWarn}>
          Upload proof before {formatDateTime(holdExpiresAt)} to keep your place.
        </p>
      )}

      {bank && (
        <>
          <div class={styles.row}>
            <div>
              <div class={styles.label}>Bank</div>
              <div class={styles.value}>{bank.bankName}</div>
            </div>
          </div>

          <div class={styles.row}>
            <div>
              <div class={styles.label}>Account name</div>
              <div class={styles.value}>{bank.accountName}</div>
            </div>
          </div>

          <div class={styles.row}>
            <div>
              <div class={styles.label}>Account number</div>
              <div class={styles.codeValue}>{bank.accountNumber}</div>
            </div>
            <Button
              variant="secondary"
              compact
              onClick={() => void copyText(bank.accountNumber, 'acct')}
              aria-label="Copy account number"
            >
              <Icon name={copiedField === 'acct' ? 'check' : 'copy'} size={16} />
              <span>{copiedField === 'acct' ? 'Copied' : 'Copy'}</span>
            </Button>
          </div>
        </>
      )}

      <div class={styles.row}>
        <div>
          <div class={styles.label}>Payment reference (put in transfer narration)</div>
          <div class={styles.codeValue}>{paymentRef}</div>
        </div>
        <Button variant="secondary" compact onClick={() => void copyText(paymentRef, 'ref')}
          aria-label="Copy payment reference">
          <Icon name={copiedField === 'ref' ? 'check' : 'copy'} size={16} />
          <span>{copiedField === 'ref' ? 'Copied' : 'Copy'}</span>
        </Button>
      </div>
    </section>
  );
}
