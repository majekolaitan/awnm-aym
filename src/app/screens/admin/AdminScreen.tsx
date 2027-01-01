import { useEffect, useState } from 'preact/hooks';
import { formatDateTime } from '@shared/format';
import type { AuditEntry, Category, UnitAdminView, UsageSummary } from '@shared/types';
import { useApp } from '../../context';
import { apiRequest } from '../../lib/api';
import { Button } from '../../components/Button';
import { AppHeader } from '../../components/Nav';
import { ErrorState, ListSkeleton } from '../../components/States';
import styles from './AdminScreen.module.css';
import { CategoriesTab } from './tabs/CategoriesTab';
import { UnitsTab } from './tabs/UnitsTab';
import { UsageTab } from './tabs/UsageTab';

type AdminTab = 'usage' | 'units' | 'categories' | 'audit';

const TAB_LABELS: Record<AdminTab, string> = {
  usage: 'Usage',
  units: 'Units',
  categories: 'Categories',
  audit: 'Audit log',
};

export default function AdminScreen() {
  const { refreshCatalogue } = useApp();
  const [tab, setTab] = useState<AdminTab>('usage');
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [units, setUnits] = useState<UnitAdminView[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [uRes, unRes, cRes, aRes] = await Promise.all([
        apiRequest<UsageSummary>('/api/admin/usage'),
        apiRequest<{ units: UnitAdminView[] }>('/api/admin/units'),
        apiRequest<{ categories: Category[] }>('/api/admin/categories'),
        apiRequest<{ entries: AuditEntry[] }>('/api/admin/audit'),
      ]);
      setUsage(uRes);
      setUnits(unRes.units);
      setCategories(cRes.categories);
      setAudit(aRes.entries);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin access required.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleChanged = async () => {
    await refreshCatalogue(true);
    await load();
  };

  return (
    <div>
      <AppHeader backHref="/manage" title="Admin" headingLevel="h1" />
      <div class="container-reading stack-4">
        <div class={styles.tabs}>
          {(['usage', 'units', 'categories', 'audit'] as AdminTab[]).map((t) => (
            <Button
              key={t}
              variant={tab === t ? 'primary' : 'secondary'}
              compact
              onClick={() => setTab(t)}
            >
              {TAB_LABELS[t]}
            </Button>
          ))}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : loading ? (
          <ListSkeleton count={4} />
        ) : tab === 'usage' && usage ? (
          <UsageTab usage={usage} />
        ) : tab === 'units' ? (
          <UnitsTab units={units} onChanged={handleChanged} />
        ) : tab === 'categories' ? (
          <CategoriesTab categories={categories} onChanged={handleChanged} />
        ) : (
          <div>
            {audit.map((entry) => (
              <div key={entry.id} class={styles.auditItem}>
                <div>
                  <strong>{entry.action}</strong> — {entry.actorLabel}
                </div>
                {entry.details && <div class="muted">{entry.details}</div>}
                <div class={`muted tabular ${styles.auditTime}`}>
                  {formatDateTime(entry.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}