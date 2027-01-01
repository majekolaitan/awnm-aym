import { useEffect, useMemo, useState } from 'preact/hooks';
import { AGE_GROUP_LABELS, PROOF_WARNING_TEXT } from '@shared/constants';
import { formatNaira } from '@shared/format';
import type { AgeGroup, RegistrationStatus } from '@shared/types';
import { useApp } from '../../context';
import { apiRequest } from '../../lib/api';
import { RegistrationBadge } from '../../components/Badge';
import { Button, LinkButton } from '../../components/Button';
import { Field, SelectInput, TextInput } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { AppHeader } from '../../components/Nav';
import { ConfirmDialog } from '../../components/Sheet';
import { Banner, EmptyState, ErrorState, ListSkeleton } from '../../components/States';
import styles from './EventRegistrationsScreen.module.css';

interface ManagedAttendee {
  id: string;
  number: string;
  name: string;
  gender: string;
  ageGroup: AgeGroup;
  under18: boolean;
  phone: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  cancelledAt: number | null;
}

interface ManagedSubmission {
  id: string;
  occurrenceKey: string;
  paymentRef: string;
  isGroup: boolean;
  email: string | null;
  phone: string | null;
  churchLabel: string | null;
  status: RegistrationStatus;
  totalDueKobo: number;
  feeKobo: number;
  senderName: string | null;
  txRef: string | null;
  hasReceipt: boolean;
  reasonOrNote: string | null;
  refundToArrange: boolean;
  txRefDuplicateWarning: boolean;
  attendees: ManagedAttendee[];
}

type ActionType =
  | 'approve'
  | 'confirm_without_proof'
  | 'reject'
  | 'undo'
  | 'reinstate'
  | 'cancel'
  | 'cancel_attendee';

const ACTION_META: Record<ActionType, { title: string; confirmLabel: string; danger: boolean }> = {
  approve: { title: 'Approve payment?', confirmLabel: 'Approve payment', danger: false },
  confirm_without_proof: {
    title: 'Confirm without proof?',
    confirmLabel: 'Confirm payment',
    danger: false,
  },
  reject: { title: 'Reject payment proof?', confirmLabel: 'Reject proof', danger: true },
  undo: { title: 'Undo confirmation?', confirmLabel: 'Undo confirmation', danger: false },
  reinstate: { title: 'Reinstate registration?', confirmLabel: 'Reinstate', danger: false },
  cancel: { title: 'Cancel registration?', confirmLabel: 'Cancel registration', danger: true },
  cancel_attendee: { title: 'Cancel attendee?', confirmLabel: 'Cancel attendee', danger: true },
};

function formatAgeGroup(group: string): string {
  return AGE_GROUP_LABELS[group as AgeGroup] ?? group;
}

export default function EventRegistrationsScreen({ id }: { id?: string }) {
  const { showToast } = useApp();
  const [title, setTitle] = useState('');
  const [unitName, setUnitName] = useState('');
  const [isOrphaned, setIsOrphaned] = useState(false);
  const [subs, setSubs] = useState<ManagedSubmission[]>([]);
  const [allOccKeys, setAllOccKeys] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [occFilter, setOccFilter] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [actionTarget, setActionTarget] = useState<{
    sub: ManagedSubmission;
    action: ActionType;
    attendee?: ManagedAttendee;
  } | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAllOccKeys([]);
  }, [id]);

  const load = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (occFilter) qs.set('occ', occFilter);
      const queryStr = qs.toString() ? `?${qs.toString()}` : '';
      const res = await apiRequest<{
        eventTitle: string;
        unitName: string;
        isOrphanedAdminAccess: boolean;
        submissions: ManagedSubmission[];
      }>(`/api/manage/events/${encodeURIComponent(id)}/registrations${queryStr}`);
      setTitle(res.eventTitle);
      setUnitName(res.unitName);
      setIsOrphaned(res.isOrphanedAdminAccess);
      setSubs(res.submissions);
      setAllOccKeys((prev) =>
        Array.from(new Set([...prev, ...res.submissions.map((s) => s.occurrenceKey)])).sort(),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load registrations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [id, statusFilter, occFilter]);

  const occOptions = useMemo(() => {
    return allOccKeys.length > 1 || (allOccKeys[0] && allOccKeys[0] !== 'single')
      ? allOccKeys
      : [];
  }, [allOccKeys]);

  const visibleSubs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return subs;
    return subs.filter(
      (s) =>
        s.paymentRef.toLowerCase().includes(q) ||
        (s.email ?? '').toLowerCase().includes(q) ||
        (s.phone ?? '').toLowerCase().includes(q) ||
        (s.churchLabel ?? '').toLowerCase().includes(q) ||
        (s.txRef ?? '').toLowerCase().includes(q) ||
        s.attendees.some(
          (a) => a.name.toLowerCase().includes(q) || a.number.toLowerCase().includes(q),
        ),
    );
  }, [subs, query]);

  const summary = useMemo(() => {
    let people = 0;
    let confirmed = 0;
    let proofSubmitted = 0;
    let pendingPayment = 0;
    let activeDueKobo = 0;
    for (const s of visibleSubs) {
      if (s.status === 'confirmed') confirmed++;
      else if (s.status === 'proof_submitted') proofSubmitted++;
      else if (s.status === 'pending_payment') pendingPayment++;
      if (s.status !== 'cancelled' && s.status !== 'expired') {
        activeDueKobo += s.totalDueKobo;
        people += s.attendees.filter((a) => !a.cancelledAt).length;
      }
    }
    return { people, confirmed, proofSubmitted, pendingPayment, activeDueKobo };
  }, [visibleSubs]);

  const needsNote =
    actionTarget?.action === 'reject' || actionTarget?.action === 'confirm_without_proof';

  const runAction = async () => {
    if (!actionTarget) return;
    if (needsNote && note.trim().length < 2) {
      setNoteError('Enter a reason or note before continuing.');
      document.getElementById('act-note')?.focus();
      return;
    }
    setNoteError('');
    setBusy(true);
    try {
      const apiAction =
        actionTarget.action === 'cancel_attendee' ? 'cancel' : actionTarget.action;
      await apiRequest(`/api/manage/submissions/${encodeURIComponent(actionTarget.sub.id)}/action`, {
        method: 'POST',
        body: JSON.stringify({
          action: apiAction,
          note: note.trim(),
          attendeeId: actionTarget.attendee?.id,
        }),
      });
      showToast('Registration updated.');
      setActionTarget(null);
      setNote('');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const renderContact = (s: ManagedSubmission) => {
    if (!s.phone && !s.email && !s.churchLabel) return null;
    return (
      <div class={`muted ${styles.small}`}>
        {s.phone && (
          <div>
            Phone: <a href={`tel:${s.phone}`}>{s.phone}</a>
          </div>
        )}
        {s.email && (
          <div>
            Email: <a href={`mailto:${s.email}`}>{s.email}</a>
          </div>
        )}
        {s.churchLabel && <div>Church: {s.churchLabel}</div>}
      </div>
    );
  };

  const renderActions = (s: ManagedSubmission) => (
    <div class={styles.actions}>
      {s.status === 'proof_submitted' && (
        <>
          <Button
            variant="primary"
            compact
            onClick={() => setActionTarget({ sub: s, action: 'approve' })}
          >
            Approve
          </Button>
          <Button
            variant="danger"
            compact
            onClick={() => setActionTarget({ sub: s, action: 'reject' })}
          >
            Reject
          </Button>
        </>
      )}
      {s.status === 'pending_payment' && (
        <Button
          variant="secondary"
          compact
          onClick={() => setActionTarget({ sub: s, action: 'confirm_without_proof' })}
        >
          Confirm without proof
        </Button>
      )}
      {s.status === 'confirmed' && s.feeKobo > 0 && (
        <Button
          variant="secondary"
          compact
          onClick={() => setActionTarget({ sub: s, action: 'undo' })}
        >
          Undo
        </Button>
      )}
      {s.status === 'expired' && (
        <Button
          variant="secondary"
          compact
          onClick={() => setActionTarget({ sub: s, action: 'reinstate' })}
        >
          Reinstate
        </Button>
      )}
      {s.status !== 'cancelled' && s.status !== 'expired' && (
        <Button
          variant="danger"
          compact
          onClick={() => setActionTarget({ sub: s, action: 'cancel' })}
        >
          {s.isGroup ? 'Cancel group' : 'Cancel'}
        </Button>
      )}
    </div>
  );

  const csvUrl = id
    ? `/api/manage/events/${encodeURIComponent(id)}/registrations.csv${occFilter ? `?occ=${encodeURIComponent(occFilter)}` : ''}`
    : '';
  const activeMeta = actionTarget ? ACTION_META[actionTarget.action] : null;

  return (
    <div>
      <AppHeader
        backHref="/manage"
        title={title || 'Registrations'}
        rightAction={
          id ? (
            <LinkButton href={csvUrl} download variant="secondary" compact>
              <Icon name="download" size={16} />
              <span>CSV</span>
            </LinkButton>
          ) : undefined
        }
      />

      <div class="container-wide stack-4">
        {unitName && <p class="muted">{unitName}</p>}
        {isOrphaned && (
          <Banner tone="info" icon="shield">
            Mission admin access: this unit currently has no active leader or is deactivated.
          </Banner>
        )}

        <div class={styles.filters}>
          <Field id="reg-filter" label="Filter by status">
            <SelectInput
              id="reg-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter((e.currentTarget as HTMLSelectElement).value)}
            >
              <option value="">All statuses</option>
              <option value="proof_submitted">Proof submitted</option>
              <option value="pending_payment">Pending payment</option>
              <option value="confirmed">Confirmed</option>
              <option value="expired">Expired</option>
              <option value="cancelled">Cancelled</option>
            </SelectInput>
          </Field>

          <Field id="reg-search" label="Search name, number, church or contact">
            <TextInput
              id="reg-search"
              type="search"
              placeholder="AY27-... or name"
              value={query}
              onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>

          {occOptions.length > 0 && (
            <Field id="reg-occ" label="Occurrence date">
              <SelectInput
                id="reg-occ"
                value={occFilter}
                onChange={(e) => setOccFilter((e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="">All dates</option>
                {occOptions.map((ok) => (
                  <option key={ok} value={ok}>
                    {ok}
                  </option>
                ))}
              </SelectInput>
            </Field>
          )}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : loading ? (
          <ListSkeleton count={4} />
        ) : visibleSubs.length === 0 ? (
          <EmptyState icon="ticket" message="No registrations match this filter." />
        ) : (
          <>
            <div class={styles.summaryBar} role="status" aria-live="polite">
              <span class="tabular">
                <strong>{summary.people}</strong> active{' '}
                {summary.people === 1 ? 'person' : 'people'}
              </span>
              <span class="tabular">
                <strong>{summary.confirmed}</strong> confirmed
              </span>
              <span class="tabular">
                <strong>{summary.proofSubmitted}</strong> proof to review
              </span>
              <span class="tabular">
                <strong>{summary.pendingPayment}</strong> pending payment
              </span>
              {summary.activeDueKobo > 0 && (
                <span class="tabular">
                  <strong>{formatNaira(summary.activeDueKobo)}</strong> total active fees
                </span>
              )}
            </div>

            {summary.proofSubmitted > 0 && (
              <Banner tone="warn" icon="alertTriangle">
                {PROOF_WARNING_TEXT}
              </Banner>
            )}

            <div class={styles.cardsList}>
              {visibleSubs.map((s) => (
                <article key={s.id} class={styles.card}>
                  <div class={styles.cardHead}>
                    <span class={`mono ${styles.ref}`}>{s.paymentRef}</span>
                    <RegistrationBadge status={s.status} />
                  </div>

                  <div class={`tabular ${styles.amount}`}>
                    {formatNaira(s.totalDueKobo)} · {s.attendees.length}{' '}
                    {s.attendees.length === 1 ? 'person' : 'people'}
                    {s.occurrenceKey !== 'single' ? ` · ${s.occurrenceKey.slice(0, 10)}` : ''}
                  </div>

                  {renderContact(s)}

                  {s.refundToArrange && (
                    <Banner tone="warn" icon="alertTriangle">
                      Refund to arrange offline
                    </Banner>
                  )}

                  {s.txRefDuplicateWarning && (
                    <Banner tone="warn" icon="alertTriangle">
                      Transaction reference matches another registration.
                    </Banner>
                  )}

                  <div class={styles.small}>
                    {s.attendees.map((a) => (
                      <div key={a.id} class={styles.attRow}>
                        <span class={a.cancelledAt ? styles.attCancelled : ''}>
                          <strong>{a.name}</strong> ({a.number}, {a.gender},{' '}
                          {formatAgeGroup(a.ageGroup)})
                          {a.under18 && a.guardianName
                            ? ` · Guardian: ${a.guardianName} (${a.guardianPhone})`
                            : ''}
                        </span>
                        {s.isGroup &&
                          !a.cancelledAt &&
                          s.status !== 'cancelled' &&
                          s.status !== 'expired' && (
                            <Button
                              variant="quiet"
                              compact
                              onClick={() =>
                                setActionTarget({ sub: s, action: 'cancel_attendee', attendee: a })
                              }
                            >
                              Cancel person
                            </Button>
                          )}
                      </div>
                    ))}
                  </div>

                  {(s.senderName || s.txRef || s.hasReceipt) && (
                    <div class={`muted ${styles.small}`}>
                      {s.senderName && <div>Sender: {s.senderName}</div>}
                      {s.txRef && <div>Bank ref: {s.txRef}</div>}
                      {s.hasReceipt && (
                        <a
                          href={`/api/manage/submissions/${encodeURIComponent(s.id)}/receipt`}
                          download
                        >
                          Download receipt
                        </a>
                      )}
                    </div>
                  )}

                  {renderActions(s)}
                </article>
              ))}
            </div>

            <div class={styles.tableWrap}>
              <table class={styles.table}>
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>Attendees &amp; Contact</th>
                    <th>Status</th>
                    <th>Amount</th>
                    <th>Proof</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSubs.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <div class={`mono ${styles.ref}`}>{s.paymentRef}</div>
                        {s.occurrenceKey !== 'single' && (
                          <div class="muted tabular">{s.occurrenceKey.slice(0, 10)}</div>
                        )}
                      </td>
                      <td>
                        {s.attendees.map((a) => (
                          <div key={a.id} class={styles.attRow}>
                            <span class={a.cancelledAt ? styles.attCancelled : ''}>
                              <strong>{a.name}</strong> · <span class="mono">{a.number}</span> (
                              {a.gender}, {formatAgeGroup(a.ageGroup)})
                              {a.under18 && a.guardianName
                                ? ` · Guardian: ${a.guardianName} (${a.guardianPhone})`
                                : ''}
                            </span>
                            {s.isGroup &&
                              !a.cancelledAt &&
                              s.status !== 'cancelled' &&
                              s.status !== 'expired' && (
                                <Button
                                  variant="quiet"
                                  compact
                                  onClick={() =>
                                    setActionTarget({
                                      sub: s,
                                      action: 'cancel_attendee',
                                      attendee: a,
                                    })
                                  }
                                >
                                  Cancel
                                </Button>
                              )}
                          </div>
                        ))}
                        {renderContact(s)}
                      </td>
                      <td>
                        <RegistrationBadge status={s.status} />
                        {s.refundToArrange && (
                          <div class={styles.small}>Refund to arrange</div>
                        )}
                      </td>
                      <td class="tabular">{formatNaira(s.totalDueKobo)}</td>
                      <td>
                        {s.senderName && <div>Sender: {s.senderName}</div>}
                        {s.txRef && <div>Ref: {s.txRef}</div>}
                        {s.txRefDuplicateWarning && (
                          <div><strong>Duplicate ref warning</strong></div>
                        )}
                        {s.hasReceipt && (
                          <a
                            href={`/api/manage/submissions/${encodeURIComponent(s.id)}/receipt`}
                            download
                          >
                            Receipt
                          </a>
                        )}
                      </td>
                      <td>{renderActions(s)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={actionTarget !== null}
        title={
          actionTarget?.action === 'cancel_attendee'
            ? `Cancel ${actionTarget.attendee?.name ?? 'attendee'}?`
            : activeMeta?.title ?? ''
        }
        message={
          actionTarget?.action === 'approve'
            ? PROOF_WARNING_TEXT
            : actionTarget?.action === 'cancel_attendee'
              ? `Cancel ${actionTarget.attendee?.name ?? ''} from ${actionTarget.sub.paymentRef}? Unpaid amounts recalculate automatically.`
              : `Update registration ${actionTarget?.sub.paymentRef ?? ''}?`
        }
        confirmLabel={activeMeta?.confirmLabel ?? 'Confirm'}
        danger={activeMeta?.danger ?? true}
        loading={busy}
        onCancel={() => {
          setActionTarget(null);
          setNote('');
          setNoteError('');
        }}
        onConfirm={() => void runAction()}
      >
        <Field
          id="act-note"
          label={needsNote ? 'Reason / note (required)' : 'Note (optional)'}
          error={noteError || undefined}
        >
          <TextInput
            id="act-note"
            required={needsNote}
            invalid={Boolean(noteError)}
            value={note}
            onInput={(e) => {
              setNote((e.currentTarget as HTMLInputElement).value);
              if (noteError) setNoteError('');
            }}
          />
        </Field>
      </ConfirmDialog>
    </div>
  );
}
