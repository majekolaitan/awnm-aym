import { useEffect, useState } from 'preact/hooks';
import { formatDateTime, formatWhatsAppUrl } from '@shared/format';
import { roleLabel } from '@shared/permissions';
import type { LeaderRole, Unit } from '@shared/types';
import { useApp } from '../../context';
import { apiRequest } from '../../lib/api';
import { Button, LinkButton } from '../../components/Button';
import { Field, SelectInput, TextInput } from '../../components/Field';
import { AppHeader } from '../../components/Nav';
import { ConfirmDialog } from '../../components/Sheet';
import { Banner, EmptyState, ErrorState, ListSkeleton } from '../../components/States';
import styles from './LeadersScreen.module.css';

interface LeaderAssignment {
  id: string;
  unitId: string;
  unitName: string;
  role: LeaderRole;
  title: string | null;
  email: string;
  name: string;
}

interface PendingInvite {
  id: string;
  unitName: string;
  role: LeaderRole;
  email: string;
  expiresAt: number;
  token: string;
}

interface LeaderRes {
  manageableUnits: Unit[];
  assignments: LeaderAssignment[];
  invitations: PendingInvite[];
}

export default function LeadersScreen() {
  const { showToast } = useApp();
  const [data, setData] = useState<LeaderRes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unitId, setUnitId] = useState('');
  const [email, setEmail] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<LeaderAssignment | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<PendingInvite | null>(null);
  const [working, setWorking] = useState(false);

  const load = async () => {
    try {
      const res = await apiRequest<LeaderRes>('/api/manage/leaders');
      setData(res);
      if (!unitId && res.manageableUnits[0]) setUnitId(res.manageableUnits[0].id);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load leaders.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const roleForUnit = (u: Unit | undefined): LeaderRole => {
    if (!u) return 'church_leader';
    if (u.level === 'mission') return 'mission_admin';
    if (u.level === 'zone') return 'zonal_leader';
    if (u.level === 'district') return 'district_leader';
    return 'church_leader';
  };

  const assign = async (e: Event) => {
    e.preventDefault();
    const u = data?.manageableUnits.find((x) => x.id === unitId);
    if (!u) return;
    setBusy(true);
    setInviteUrl(null);
    try {
      const res = await apiRequest<{ immediate: boolean; inviteUrl?: string }>('/api/manage/leaders', {
        method: 'POST',
        body: JSON.stringify({
          unitId,
          role: roleForUnit(u),
          email,
          title: title || undefined,
        }),
      });
      showToast(`Will be assigned as: ${roleLabel(roleForUnit(u))}`);
      setEmail('');
      setTitle('');
      if (res.immediate) {
        showToast('Leader role assigned immediately.');
      } else {
        setInviteUrl(res.inviteUrl ?? null);
        showToast('Invitation created (valid 14 days).');
      }
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not assign leader.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const confirmRemove = async () => {
    if (!removeTarget) return;
    setWorking(true);
    try {
      await apiRequest(`/api/manage/leaders/${encodeURIComponent(removeTarget.id)}`, {
        method: 'DELETE',
      });
      showToast('Leader removed.');
      setRemoveTarget(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove leader.', 'danger');
    } finally {
      setWorking(false);
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    setWorking(true);
    try {
      await apiRequest(`/api/manage/invitations/${encodeURIComponent(revokeTarget.id)}`, {
        method: 'DELETE',
      });
      showToast('Invitation revoked.');
      setRevokeTarget(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not revoke invitation.', 'danger');
    } finally {
      setWorking(false);
    }
  };

  const copyInvite = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      showToast('Invite link copied.');
    } catch {
      showToast('Could not copy link.', 'danger');
    }
  };

  return (
    <div>
      <AppHeader backHref="/manage" title="Leaders" headingLevel="h1" />
      <div class="container-reading stack-6">
        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : !data ? (
          <ListSkeleton count={4} />
        ) : (
          <>
            {data.manageableUnits.length > 0 && (
              <form class="stack-3" onSubmit={(e) => void assign(e)}>
                <h2>Assign or invite a leader</h2>
                <Field id="ld-unit" label="Unit" required>
                  <SelectInput
                    id="ld-unit"
                    value={unitId}
                    onChange={(e) => setUnitId((e.currentTarget as HTMLSelectElement).value)}
                  >
                    {data.manageableUnits.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.level})
                      </option>
                    ))}
                  </SelectInput>
                </Field>
                <Field id="ld-email" label="Email address" required>
                  <TextInput
                    id="ld-email"
                    type="email"
                    required
                    value={email}
                    onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Field id="ld-title" label="Title (optional)">
                  <TextInput
                    id="ld-title"
                    placeholder="AY Leader"
                    value={title}
                    onInput={(e) => setTitle((e.currentTarget as HTMLInputElement).value)}
                  />
                </Field>
                <Button type="submit" variant="primary" fullWidth loading={busy} loadingText="Saving...">
                  Assign leader
                </Button>
                {inviteUrl && (
                  <Banner tone="info" icon="share">
                    <div class="stack-2">
                      <div>Share this 14-day invitation link:</div>
                      <div class={styles.actions}>
                        <Button
                          variant="secondary"
                          compact
                          onClick={() => void copyInvite(inviteUrl)}
                        >
                          Copy link
                        </Button>
                        <LinkButton
                          href={formatWhatsAppUrl('', `You are invited to lead on AY Events: ${inviteUrl}`)}
                          target="_blank"
                          rel="noopener noreferrer"
                          variant="secondary"
                          compact
                        >
                          WhatsApp
                        </LinkButton>
                      </div>
                    </div>
                  </Banner>
                )}
              </form>
            )}

            <section class="stack-2">
              <h2>Active leaders</h2>
              {data.assignments.length === 0 ? (
                <EmptyState icon="user" message="No leaders assigned yet." />
              ) : (
                data.assignments.map((a) => (
                  <div key={a.id} class={styles.row}>
                    <div>
                      <strong>{a.name || a.email}</strong>
                      <div class={`muted ${styles.meta}`}>
                        {a.name && a.email ? `${a.email} · ` : ''}
                        {roleLabel(a.role)} · {a.unitName}
                        {a.title ? ` (${a.title})` : ''}
                      </div>
                    </div>
                    <Button variant="danger" compact onClick={() => setRemoveTarget(a)}>
                      Remove
                    </Button>
                  </div>
                ))
              )}
            </section>

            {data.invitations.length > 0 && (
              <section class="stack-2">
                <h2>Pending invitations</h2>
                {data.invitations.map((inv) => {
                  const link = `${window.location.origin}/sign-in?invite=${encodeURIComponent(inv.token)}`;
                  return (
                    <div key={inv.id} class={styles.row}>
                      <div>
                        <strong>{inv.email}</strong>
                        <div class={`muted ${styles.meta}`}>
                          {roleLabel(inv.role)} · {inv.unitName} · expires {formatDateTime(inv.expiresAt)}
                        </div>
                      </div>
                      <div class={styles.actions}>
                        <Button variant="secondary" compact onClick={() => void copyInvite(link)}>
                          Copy link
                        </Button>
                        <LinkButton
                          href={formatWhatsAppUrl('', `You are invited to lead on AY Events: ${link}`)}
                          target="_blank"
                          rel="noopener noreferrer"
                          variant="secondary"
                          compact
                        >
                          WhatsApp
                        </LinkButton>
                        <Button variant="danger" compact onClick={() => setRevokeTarget(inv)}>
                          Revoke
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={removeTarget !== null}
        title="Remove leader?"
        message={
          removeTarget
            ? `Remove ${removeTarget.name || removeTarget.email} as ${roleLabel(removeTarget.role)} for ${removeTarget.unitName}? This takes effect immediately.`
            : ''
        }
        confirmLabel="Remove leader"
        loading={working}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => void confirmRemove()}
      />

      <ConfirmDialog
        open={revokeTarget !== null}
        title="Revoke invitation?"
        message={
          revokeTarget
            ? `Revoke the pending invitation sent to ${revokeTarget.email} for ${revokeTarget.unitName}?`
            : ''
        }
        confirmLabel="Revoke invitation"
        loading={working}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => void confirmRevoke()}
      />
    </div>
  );
}
