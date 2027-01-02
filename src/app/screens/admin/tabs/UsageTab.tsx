import { formatBytes, formatDateTime } from '@shared/format';
import type { UsageSummary } from '@shared/types';
import { Banner } from '../../../components/States';
import styles from '../AdminScreen.module.css';

function UsageMeter({
  label,
  used,
  limit,
  format,
}: {
  label: string;
  used: number;
  limit: number;
  format: (n: number) => string;
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const meterCls = [
    styles.meter,
    pct >= 90 ? styles.meterDanger : pct >= 70 ? styles.meterWarn : '',
  ]
    .filter(Boolean)
    .join(' ');
  const pctCls = [
    styles.meterPct,
    pct >= 90 ? styles.meterPctDanger : pct >= 70 ? styles.meterPctWarn : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div class={meterCls}>
      <div class={styles.meterHead}>
        <span>{label}</span>
        <span class={`tabular ${pctCls}`}>{pct}%</span>
      </div>
      <div class={`muted tabular ${styles.meterSub}`}>
        {format(used)} of {format(limit)}
      </div>
    </div>
  );
}

export function UsageTab({ usage }: { usage: UsageSummary }) {
  return (
    <div class="stack-3">
      <UsageMeter
        label="Emails sent today (UTC)"
        used={usage.emailsSentToday}
        limit={usage.emailsLimit}
        format={(n) => String(n)}
      />
      <UsageMeter
        label="File storage (KV)"
        used={usage.kvBytesUsed}
        limit={usage.kvBytesLimit}
        format={formatBytes}
      />
      <UsageMeter
        label="Public catalogue (gzip)"
        used={usage.catalogueBytes}
        limit={usage.catalogueBytesLimit}
        format={formatBytes}
      />
      <Banner tone={usage.failedJobsCount > 0 ? 'warn' : 'neutral'} icon="bell">
        Failed jobs: {usage.failedJobsCount}
        {(usage.exhaustedEmailsCount ?? 0) > 0
          ? ` · Exhausted emails: ${usage.exhaustedEmailsCount}`
          : ''}
        {(usage.staleInFlightEmailsCount ?? 0) > 0
          ? ` · Stuck in-flight emails: ${usage.staleInFlightEmailsCount}`
          : ''}
        {usage.lastJobRunAt ? ` · Last run ${formatDateTime(usage.lastJobRunAt)}` : ''}
      </Banner>
    </div>
  );
}