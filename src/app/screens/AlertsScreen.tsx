import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { formatDateTime } from '@shared/format';
import type { AlertItem } from '@shared/types';
import { useApp } from '../context';
import { apiRequest } from '../lib/api';
import { AppHeader } from '../components/Nav';
import { EmptyState, ErrorState, ListSkeleton } from '../components/States';
import styles from './AlertsScreen.module.css';

export function AlertsScreen() {
  const { route } = useLocation();
  const { profile, refreshUnreadAlerts } = useApp();
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!profile) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ alerts: AlertItem[] }>('/api/me/alerts?markSeen=1');
      setAlerts(res.alerts);
      await refreshUnreadAlerts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load alerts. Try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [profile]);

  return (
    <div>
      <AppHeader backHref="/" title="Alerts" headingLevel="h1" />
      <div class="container-reading">
        {!profile ? (
          <EmptyState
            icon="bell"
            message="Sign in to view your in-app alerts."
            actionLabel="Sign in"
            onAction={() => route('/sign-in')}
          />
        ) : loading ? (
          <ListSkeleton count={4} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : alerts.length === 0 ? (
          <EmptyState icon="bell" message="You have no alerts yet." />
        ) : (
          <div>
            {alerts.map((a) => (
              <a key={a.id} href={a.link} class={styles.item}>
                <div class={a.unread ? styles.titleUnread : styles.title}>{a.title}</div>
                <div class={`muted ${styles.body}`}>{a.body}</div>
                <div class={`muted tabular ${styles.time}`}>{formatDateTime(a.createdAt)}</div>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
