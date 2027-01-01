import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { formatDateTime } from '@shared/format';
import { isMissionAdmin } from '@shared/permissions';
import type { BankAccount, ManagedEvent } from '@shared/types';
import { useApp } from '../../context';
import { apiRequest } from '../../lib/api';
import { EventStatusBadge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Field, TextInput } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { AppHeader } from '../../components/Nav';
import { Sheet } from '../../components/Sheet';
import { EmptyState, ErrorState, ListSkeleton } from '../../components/States';

interface ManagedUnitItem {
  id: string;
  level: string;
  name: string;
  bank: BankAccount | null;
}

interface OrphanedEventItem extends ManagedEvent {
  unitName: string;
  unitActive: boolean;
  pendingProofCount: number;
}

interface OverviewRes {
  units: ManagedUnitItem[];
  events: Array<ManagedEvent & { pendingProofCount: number }>;
  orphanedEvents?: OrphanedEventItem[];
}

export default function ManageHomeScreen() {
  const { route } = useLocation();
  const { profile, showToast } = useApp();
  const [data, setData] = useState<OverviewRes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bankUnit, setBankUnit] = useState<ManagedUnitItem | null>(null);
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [savingBank, setSavingBank] = useState(false);

  const load = async () => {
    try {
      const res = await apiRequest<OverviewRes>('/api/manage/overview');
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load events.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const openBankEditor = (u: ManagedUnitItem) => {
    setBankUnit(u);
    setBankName(u.bank?.bankName ?? '');
    setAccountName(u.bank?.accountName ?? '');
    setAccountNumber(u.bank?.accountNumber ?? '');
  };

  const saveBank = async (e: Event) => {
    e.preventDefault();
    if (!bankUnit) return;
    setSavingBank(true);
    try {
      await apiRequest(`/api/manage/units/${encodeURIComponent(bankUnit.id)}/bank`, {
        method: 'PUT',
        body: JSON.stringify({ bankName, accountName, accountNumber }),
      });
      showToast('Saved bank account updated.');
      setBankUnit(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save bank account.', 'danger');
    } finally {
      setSavingBank(false);
    }
  };

  const admin = profile ? isMissionAdmin(profile.assignments, profile.isSuperAdmin) : false;

  return (
    <div>
      <AppHeader
        title="Manage"
        rightAction={
          <a href="/manage/events/new">
            <Button variant="primary" compact>
              <Icon name="plus" size={18} />
              <span>New event</span>
            </Button>
          </a>
        }
      />

      <div class="container-reading stack-6">
        <div class="row-wrap">
          <a href="/manage/leaders">
            <Button variant="secondary" compact>
              Leaders
            </Button>
          </a>
          {admin && (
            <a href="/admin">
              <Button variant="secondary" compact>
                Admin console
              </Button>
            </a>
          )}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : !data ? (
          <ListSkeleton count={4} />
        ) : (
          <>
            <section class="stack-2">
              <h2>Your events</h2>
              {data.events.length === 0 ? (
                <EmptyState
                  icon="calendar"
                  message="No events yet for your units."
                  actionLabel="Create event"
                  onAction={() => route('/manage/events/new')}
                />
              ) : (
                data.events.map((ev) => (
                  <div key={ev.id} class="manage-row">
                    <div class="row-wrap">
                      <strong>{ev.title}</strong>
                      <EventStatusBadge status={ev.status} />
                      {ev.pendingProofCount > 0 && (
                        <span class="manage-proof-note">
                          {ev.pendingProofCount} proof to review
                        </span>
                      )}
                    </div>
                    <div class="muted tabular manage-meta">
                      {formatDateTime(ev.startAt, 'Africa/Lagos', !ev.allDay)}
                    </div>
                    <div class="row-wrap">
                      <a href={`/manage/events/${ev.id}`}>
                        <Button variant="secondary" compact>
                          Edit
                        </Button>
                      </a>
                      {ev.registration.enabled && (
                        <a href={`/manage/events/${ev.id}/registrations`}>
                          <Button variant="secondary" compact>
                            Registrations
                          </Button>
                        </a>
                      )}
                      {ev.status === 'published' && (
                        <a href={`/e/${ev.slug}-${ev.code}`}>
                          <Button variant="quiet" compact>
                            View page
                          </Button>
                        </a>
                      )}
                    </div>
                  </div>
                ))
              )}
            </section>

            {admin && (data.orphanedEvents?.length ?? 0) > 0 && (
              <section class="stack-2">
                <h2>Orphaned &amp; deactivated unit events</h2>
                <p class="muted">
                  Mission admin access for units with no active leader or marked inactive.
                </p>
                {data.orphanedEvents!.map((ev) => (
                  <div key={ev.id} class="manage-row">
                    <div class="row-wrap">
                      <strong>{ev.title}</strong>
                      <EventStatusBadge status={ev.status} />
                      {ev.pendingProofCount > 0 && (
                        <span class="manage-proof-note">
                          {ev.pendingProofCount} proof to review
                        </span>
                      )}
                    </div>
                    <div class="muted tabular manage-meta">
                      {ev.unitName}
                      {ev.unitActive ? ' (no active leader)' : ' (inactive unit)'} ·{' '}
                      {formatDateTime(ev.startAt, 'Africa/Lagos', !ev.allDay)}
                    </div>
                    <div class="row-wrap">
                      <a href={`/manage/events/${ev.id}`}>
                        <Button variant="secondary" compact>
                          View / Hide
                        </Button>
                      </a>
                      {ev.registration.enabled && (
                        <a href={`/manage/events/${ev.id}/registrations`}>
                          <Button variant="secondary" compact>
                            Registrations
                          </Button>
                        </a>
                      )}
                      {ev.status === 'published' && (
                        <a href={`/e/${ev.slug}-${ev.code}`}>
                          <Button variant="quiet" compact>
                            View page
                          </Button>
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </section>
            )}

            <section class="stack-2">
              <h2>Saved bank accounts</h2>
              <p class="muted">
                Used to prefill new paid events. Editing here does not change already-published events.
              </p>
              {data.units.map((u) => (
                <div key={u.id} class="manage-bank-row">
                  <div>
                    <div class="manage-bank-name">{u.name}</div>
                    <div class="muted manage-meta">
                      {u.bank ? `${u.bank.bankName} · ${u.bank.accountNumber}` : 'No saved account'}
                    </div>
                  </div>
                  <Button variant="secondary" compact onClick={() => openBankEditor(u)}>
                    {u.bank ? 'Edit' : 'Add'}
                  </Button>
                </div>
              ))}
            </section>
          </>
        )}
      </div>

      <Sheet
        open={bankUnit !== null}
        title={`Bank account — ${bankUnit?.name ?? ''}`}
        onClose={() => setBankUnit(null)}
      >
        <form class="stack-3" onSubmit={(e) => void saveBank(e)}>
          <Field id="bk-name" label="Bank name" required>
            <TextInput
              id="bk-name"
              required
              value={bankName}
              onInput={(e) => setBankName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <Field id="bk-acct-name" label="Account name" required>
            <TextInput
              id="bk-acct-name"
              required
              value={accountName}
              onInput={(e) => setAccountName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <Field id="bk-acct-num" label="Account number (10 digits)" required>
            <TextInput
              id="bk-acct-num"
              inputMode="numeric"
              pattern="[0-9]{10}"
              maxLength={10}
              required
              value={accountNumber}
              onInput={(e) => setAccountNumber((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <Button type="submit" variant="primary" fullWidth loading={savingBank} loadingText="Saving...">
            Save bank account
          </Button>
        </form>
      </Sheet>
    </div>
  );
}
