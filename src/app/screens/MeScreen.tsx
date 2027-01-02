import { useEffect, useMemo, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { CONSENT_TEXT_ADULT } from '@shared/constants';
import { isAnyLeader, isMissionAdmin, roleLabel } from '@shared/permissions';
import type { NotificationPrefs } from '@shared/types';
import { useApp } from '../context';
import { apiRequest } from '../lib/api';
import { isIosDevice, isStandalonePwa, subscribeToPush } from '../lib/push';
import { Button, LinkButton } from '../components/Button';
import { Checkbox, Field, SelectInput, TextInput } from '../components/Field';
import { AppHeader } from '../components/Nav';
import { ConfirmDialog  } from '../components/Sheet';
import { Banner, ErrorState, DetailSkeleton } from '../components/States';

export function MeScreen() {
  const { route } = useLocation();
  const {
    profile,
    authLoading,
    units,
    refreshProfile,
    patchProfilePreferences,
    signOut,
    showToast,
  } = useApp();

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [districtId, setDistrictId] = useState('');
  const [churchId, setChurchId] = useState('');
  const [churchOther, setChurchOther] = useState('');
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPrefs>({
    reminders: true,
    newEvents: true,
    changes: true,
    payments: true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePreview, setDeletePreview] = useState<{
    futureRegistrations: Array<{ paymentRef: string; eventTitle: string; isGroup: boolean }>;
    roleCount: number;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deletePreviewLoading, setDeletePreviewLoading] = useState(false);
  const [pushPerm, setPushPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported',
  );

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.fullName);
    setPhone(profile.phone);
    setDistrictId(profile.districtId);
    setChurchId(profile.churchId ?? (profile.churchOther ? 'other' : ''));
    setChurchOther(profile.churchOther ?? '');
    setPrefs(profile.preferences);
  }, [profile]);

  const districts = useMemo(
    () => units.filter((u) => u.active && u.level === 'district'),
    [units],
  );
  const churches = useMemo(
    () => units.filter((u) => u.active && u.level === 'church' && u.parentId === districtId),
    [units, districtId],
  );

  const saveProfile = async (e: Event) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiRequest('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName,
          phone,
          districtId,
          churchId: churchId && churchId !== 'other' ? churchId : null,
          churchOther: churchId === 'other' ? churchOther : null,
          adultConfirmed: profile?.profileComplete ? true : adultConfirmed,
          privacyConsent: profile?.profileComplete ? true : privacyConsent,
        }),
      });
      await refreshProfile();
      showToast('Profile saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setSaving(false);
    }
  };

  const togglePref = async (key: keyof NotificationPrefs, val: boolean) => {
    const prev = prefs;
    const next = { ...prefs, [key]: val };
    setPrefs(next);
    try {
      await apiRequest('/api/me', { method: 'PATCH', body: JSON.stringify(next) });
      patchProfilePreferences(next);
      showToast('Notification settings updated.');
    } catch {
      setPrefs(prev);
      showToast('Could not save setting.', 'danger');
    }
  };

  const openDeleteDialog = async () => {
    setDeleteOpen(true);
    setDeletePreview(null);
    setDeletePreviewLoading(true);
    try {
      const preview = await apiRequest<NonNullable<typeof deletePreview>>('/api/me/delete-preview');
      setDeletePreview(preview);
    } catch {
      setDeletePreview({ futureRegistrations: [], roleCount: 0 });
    } finally {
      setDeletePreviewLoading(false);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await apiRequest('/api/me', { method: 'DELETE' });
      setDeleteOpen(false);
      await signOut();
      route('/');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete account.', 'danger');
    } finally {
      setDeleting(false);
    }
  };

  if (authLoading && !profile) {
    return (
      <div>
        <AppHeader title="Me" headingLevel="h1" />
        <div class="container-form">
          <DetailSkeleton />
        </div>
      </div>
    );
  }

  if (!authLoading && !profile) {
    return (
      <div>
        <AppHeader title="Me" />
        <div class="container-form stack-4">
          <h1>Your account</h1>
          <p class="muted">
            Sign in to sync tickets across devices, register groups, and receive in-app alerts.
          </p>
          <LinkButton href="/sign-in" variant="primary" fullWidth>
            Sign in
          </LinkButton>
          <LinkButton href="/find-ticket" variant="secondary" fullWidth>
            Find my ticket
          </LinkButton>
          {isIosDevice() && !isStandalonePwa() && (
            <Banner tone="info" icon="bell">
              On iPhone or iPad, tap Share then Add to Home Screen to install and receive reminders.
            </Banner>
          )}
          <a href="/privacy">Privacy notice</a>
        </div>
      </div>
    );
  }

  return (
    <div>
      <AppHeader title="Me" headingLevel="h1" />
      <div class="container-form stack-6">
        {profile && !profile.profileComplete && (
          <Banner tone="warn" icon="user">
            Complete your profile below to finish setting up your account.
          </Banner>
        )}

        {profile && (
          <form class="stack-3" onSubmit={(e) => void saveProfile(e)}>
            <h2>Profile</h2>
            <p class="muted">{profile.email} (email cannot be changed)</p>
            {error && <ErrorState message={error} />}
            <Field id="me-name" label="Full name" required>
              <TextInput
                id="me-name"
                required
                value={fullName}
                onInput={(e) => setFullName((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>
            <Field id="me-phone" label="Phone number" required>
              <TextInput
                id="me-phone"
                type="tel"
                required
                value={phone}
                onInput={(e) => setPhone((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>
            <Field id="me-district" label="District" required>
              <SelectInput
                id="me-district"
                required
                value={districtId}
                onChange={(e) => {
                  setDistrictId((e.currentTarget as HTMLSelectElement).value);
                  setChurchId('');
                }}
              >
                <option value="">Choose district...</option>
                {districts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field id="me-church" label="Church">
              <SelectInput
                id="me-church"
                value={churchId}
                onChange={(e) => setChurchId((e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="">Choose church...</option>
                {churches.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                  </option>
                ))}
                <option value="other">My church is not listed</option>
              </SelectInput>
            </Field>
            {churchId === 'other' && (
              <Field id="me-church-other" label="Your church name" required>
                <TextInput
                  id="me-church-other"
                  required
                  value={churchOther}
                  onInput={(e) => setChurchOther((e.currentTarget as HTMLInputElement).value)}
                />
              </Field>
            )}

            {!profile.profileComplete && (
              <>
                <Checkbox
                  id="me-adult"
                  checked={adultConfirmed}
                  onChange={setAdultConfirmed}
                  label="I confirm that I am 18 years old or over."
                />
                <Checkbox
                  id="me-consent"
                  checked={privacyConsent}
                  onChange={setPrivacyConsent}
                  label={
                    <span>
                      {CONSENT_TEXT_ADULT}{' '}
                      <a href="/privacy" target="_blank" rel="noopener noreferrer">
                        Privacy notice
                      </a>
                    </span>
                  }
                />
              </>
            )}

            <Button type="submit" variant="primary" fullWidth loading={saving} loadingText="Saving...">
              Save profile
            </Button>
          </form>
        )}

        {profile && profile.assignments.length > 0 && (
          <section class="stack-2">
            <h2>Your leadership roles</h2>
            {profile.assignments.map((a) => (
              <div key={a.id}>
                <strong>{roleLabel(a.role)}</strong> — {a.unitName}
                {a.title ? ` (${a.title})` : ''}
              </div>
            ))}
            {isAnyLeader(profile.assignments, profile.isSuperAdmin) && (
              <LinkButton href="/manage" variant="secondary" fullWidth>
                Open Manage
              </LinkButton>
            )}
            {isMissionAdmin(profile.assignments, profile.isSuperAdmin) && (
              <LinkButton href="/admin" variant="secondary" fullWidth>
                Open Admin
              </LinkButton>
            )}
          </section>
        )}

        {profile && (
          <section class="stack-2">
            <h2>Push notifications</h2>
            <p class="muted">
              In-app alerts and registration emails are always kept. These switches control push
              notifications.
            </p>
            <Checkbox
              id="pref-rem"
              checked={prefs.reminders}
              onChange={(v) => void togglePref('reminders', v)}
              label="Event reminders"
            />
            <Checkbox
              id="pref-new"
              checked={prefs.newEvents}
              onChange={(v) => void togglePref('newEvents', v)}
              label="New events in my units"
            />
            <Checkbox
              id="pref-chg"
              checked={prefs.changes}
              onChange={(v) => void togglePref('changes', v)}
              label="Date, venue and cancellation changes"
            />
            <Checkbox
              id="pref-pay"
              checked={prefs.payments}
              onChange={(v) => void togglePref('payments', v)}
              label="Payment updates"
            />
            <Button
              variant="secondary"
              compact
              disabled={pushPerm === 'denied'}
              onClick={() => {
                void subscribeToPush().then((res) => {
                  if (typeof window !== 'undefined' && 'Notification' in window) {
                    setPushPerm(Notification.permission);
                  }
                  showToast(
                    res.ok ? 'Push notifications enabled on this device.' : res.message,
                    res.ok ? 'ok' : 'warn',
                  );
                });
              }}
            >
              {pushPerm === 'granted'
                ? 'Push enabled (refresh subscription)'
                : pushPerm === 'denied'
                  ? 'Push blocked in browser settings'
                  : 'Enable push on this device'}
            </Button>
          </section>
        )}

        {profile && (
          <section class="stack-3">
            {isIosDevice() && !isStandalonePwa() && (
              <Banner tone="info" icon="bell">
                On iPhone or iPad, tap Share then Add to Home Screen to install and receive reminders.
              </Banner>
            )}
            <a href="/privacy">Privacy notice</a>
            <Button variant="secondary" fullWidth onClick={() => void signOut()}>
              Sign out
            </Button>
            <Button variant="danger" fullWidth onClick={() => void openDeleteDialog()}>
              Delete account
            </Button>
          </section>
        )}

        <ConfirmDialog
          open={deleteOpen}
          title="Delete your account?"
          message="Your future registrations (including groups) will be cancelled, past records anonymised, and leadership roles removed. Unit events stay published."
          confirmLabel="Delete account"
          loading={deleting || deletePreviewLoading}
          dismissLabel="Keep account"
          onCancel={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        >
          {deletePreviewLoading && (
            <p class="muted">Checking your registrations and roles...</p>
          )}
          {deletePreview && (deletePreview.futureRegistrations.length > 0 || deletePreview.roleCount > 0) && (
            <div class="stack-2">
              {deletePreview.futureRegistrations.length > 0 && (
                <>
                  <strong>Registrations that will be cancelled:</strong>
                  <ul>
                    {deletePreview.futureRegistrations.map((r) => (
                      <li key={r.paymentRef}>
                        {r.eventTitle} ({r.paymentRef}{r.isGroup ? ', group' : ''})
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {deletePreview.roleCount > 0 && (
                <p>
                  <strong>Leadership roles removed:</strong> {deletePreview.roleCount}
                </p>
              )}
            </div>
          )}
        </ConfirmDialog>
      </div>
    </div>
  );
}
