import { useEffect, useState } from 'preact/hooks';
import { formatDateTime } from '@shared/format';
import type { AlertItem } from '@shared/types';
import { useApp } from '../context';
import { apiRequest } from '../lib/api';
import { AppHeader } from '../components/Nav';
import { EmptyState, ListSkeleton } from '../components/States';

export function AlertsScreen() {
  const { profile, refreshUnreadAlerts } = useApp();
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!profile) {
      setLoading(false);
      return;
    }
    void (async () => {
      try {
        const res = await apiRequest<{ alerts: AlertItem[] }>('/api/me/alerts?markSeen=1');
        setAlerts(res.alerts);
        await refreshUnreadAlerts();
      } catch {
        // leave empty
      } finally {
        setLoading(false);
      }
    })();
  }, [profile]);

  return (
    <div>
      <AppHeader backHref="/" title="Alerts" />
      <div class="container-reading">
        {!profile ? (
          <EmptyState
            icon="bell"
            message="Sign in to view your in-app alerts."
            actionLabel="Sign in"
            onAction={() => {
              window.location.href = '/sign-in';
            }}
          />
        ) : loading ? (
          <ListSkeleton count={4} />
        ) : alerts.length === 0 ? (
          <EmptyState icon="bell" message="You have no alerts yet." />
        ) : (
          <div>
            {alerts.map((a) => (
              <a key={a.id} href={a.link} class="alert-item">
                <div class={a.unread ? 'alert-title-unread' : 'alert-title'}>{a.title}</div>
                <div class="muted alert-body">{a.body}</div>
                <div class="muted tabular alert-time">{formatDateTime(a.createdAt)}</div>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
