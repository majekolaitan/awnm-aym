import { useEffect, useState } from 'preact/hooks';
import { MAX_RECEIPT_PDF_BYTES } from '@shared/constants';
import { formatDateTime } from '@shared/format';
import type { BankAccount, TicketSummary } from '@shared/types';
import { useApp } from '../context';
import { apiRequest } from '../lib/api';
import { compressReceiptImage } from '../lib/images';
import { RegistrationBadge } from '../components/Badge';
import { Button } from '../components/Button';
import { FilePicker } from '../components/FilePicker';
import { Field, TextInput } from '../components/Field';
import { AppHeader } from '../components/Nav';
import { PaymentPanel } from '../components/PaymentPanel';
import { ConfirmDialog } from '../components/Sheet';
import { Banner, DetailSkeleton, ErrorState } from '../components/States';
import { TicketCard } from '../components/TicketCard';
import groupStyles from '../components/TicketGroup.module.css';

interface ManagePayload {
  purpose: 'view' | 'proof' | 'manage';
  submissionId: string;
  eventId: string;
  code: string;
  slug: string;
  eventTitle: string;
  eventStatus: TicketSummary['eventStatus'];
  occurrenceKey: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  venue: string;
  town: string;
  unitName: string;
  paymentRef: string;
  isGroup: boolean;
  status: TicketSummary['status'];
  feeKobo: number;
  totalDueKobo: number;
  holdExpiresAt: number | null;
  senderName: string | null;
  txRef: string | null;
  hasReceipt: boolean;
  rejectReason: string | null;
  bank: BankAccount | null;
  attendees: Array<{
    id: string;
    number: string;
    name: string;
    gender: TicketSummary['gender'];
    ageGroup: TicketSummary['ageGroup'];
    cancelledAt: number | null;
    viewToken: string;
  }>;
  checkedAt: number;
}

export function GuestManageScreen({ token }: { token?: string }) {
  const { profile, showToast } = useApp();
  const [data, setData] = useState<ManagePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [senderName, setSenderName] = useState('');
  const [txRef, setTxRef] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelAttendee, setCancelAttendee] = useState<{ id: string; name: string } | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const load = async () => {
    if (!token) return;
    try {
      const res = await apiRequest<ManagePayload>(`/api/tickets/${encodeURIComponent(token)}`);
      setData(res);
      setSenderName(res.senderName || '');
      setTxRef(res.txRef || '');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this link.');
    }
  };

  useEffect(() => {
    void load();
  }, [token]);

  const handleProofSubmit = async (e: Event) => {
    e.preventDefault();
    if (!token) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.set('senderName', senderName);
      form.set('txRef', txRef);
      if (file) {
        if (file.type === 'application/pdf') {
          if (file.size > MAX_RECEIPT_PDF_BYTES) {
            throw new Error('PDF receipt must be 500 KB or smaller.');
          }
          form.set('receipt', file);
        } else {
          const compressed = await compressReceiptImage(file);
          form.set('receipt', compressed, 'receipt.jpg');
        }
      }
      const res = await apiRequest<{ ok: boolean; warning?: string }>(
        `/api/tickets/${encodeURIComponent(token)}/proof`,
        {
          method: 'POST',
          body: form,
        },
      );
      showToast(res.warning || 'Proof submitted for review.', res.warning ? 'warn' : 'ok');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not upload proof.', 'danger');
    } finally {
      setUploading(false);
    }
  };

  const handleCancel = async () => {
    if (!token) return;
    setCancelling(true);
    try {
      await apiRequest(`/api/tickets/${encodeURIComponent(token)}/cancel`, {
        method: 'POST',
        body: JSON.stringify(cancelAttendee ? { attendeeId: cancelAttendee.id } : {}),
      });
      showToast(cancelAttendee ? `${cancelAttendee.name} cancelled.` : 'Registration cancelled.');
      setCancelOpen(false);
      setCancelAttendee(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not cancel.', 'danger');
    } finally {
      setCancelling(false);
    }
  };

  const handleClaim = async () => {
    if (!token) return;
    try {
      await apiRequest(`/api/tickets/${encodeURIComponent(token)}/claim`, { method: 'POST' });
      showToast('Added to your account.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not link ticket.', 'danger');
    }
  };

  return (
    <div>
      <AppHeader backHref="/tickets" title="Manage registration" />
      <div class="container-reading stack-4">
        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : !data ? (
          <DetailSkeleton />
        ) : (
          <>
            {data.eventStatus === 'hidden' && (
              <Banner tone="warn" icon="eyeOff">
                This event is currently hidden. Proof upload and reminders are paused.
              </Banner>
            )}

            {data.rejectReason && (
              <Banner tone="warn" icon="alertTriangle">
                Previous proof rejected: {data.rejectReason}
              </Banner>
            )}

            {(data.status === 'pending_payment' || data.status === 'proof_submitted') &&
              data.feeKobo > 0 && (
                <>
                  <PaymentPanel
                    amountKobo={data.totalDueKobo}
                    bank={data.bank}
                    paymentRef={data.paymentRef}
                    holdExpiresAt={data.status === 'pending_payment' ? data.holdExpiresAt : null}
                  />

                  {(data.purpose === 'proof' || data.purpose === 'manage') &&
                    data.eventStatus !== 'hidden' && (
                      <form class="stack-3" onSubmit={(e) => void handleProofSubmit(e)}>
                        <h2>Submit payment proof</h2>
                        <Field id="sender-name" label="Sender's account name" required>
                          <TextInput
                            id="sender-name"
                            required
                            value={senderName}
                            onInput={(e) =>
                              setSenderName((e.currentTarget as HTMLInputElement).value)
                            }
                          />
                        </Field>
                        <Field
                          id="tx-ref"
                          label="Bank transaction reference"
                          hint="Provide this reference, a receipt file, or both."
                        >
                          <TextInput
                            id="tx-ref"
                            value={txRef}
                            onInput={(e) => setTxRef((e.currentTarget as HTMLInputElement).value)}
                          />
                        </Field>
                        <Field
                          id="receipt-file"
                          label="Receipt (image or PDF)"
                          hint="Images are compressed automatically. PDFs max 500 KB."
                        >
                          <FilePicker
                            id="receipt-file"
                            accept="image/*,application/pdf"
                            label={file ? 'Replace receipt' : 'Choose receipt (image or PDF)'}
                            disabled={uploading}
                            selectedFileName={file?.name ?? null}
                            selectedFileSize={file?.size ?? null}
                            onSelect={(picked) => setFile(picked ?? null)}
                            onClear={file ? () => setFile(null) : undefined}
                          />
                        </Field>
                        {data.hasReceipt && token && (
                          <a href={`/api/tickets/${encodeURIComponent(token)}/receipt`} download>
                            Download uploaded receipt
                          </a>
                        )}
                        <Button
                          type="submit"
                          variant="primary"
                          fullWidth
                          loading={uploading}
                          loadingText="Submitting..."
                        >
                          {data.status === 'proof_submitted' ? 'Replace proof' : 'Submit proof'}
                        </Button>
                      </form>
                    )}
                </>
              )}

            {data.attendees.length > 1 && (
              <section class={groupStyles.groupCard}>
                <div class={groupStyles.groupHead}>
                  <div>
                    <h2 class={groupStyles.groupTitle}>{data.eventTitle}</h2>
                    <div class={`${groupStyles.groupMeta} tabular`}>
                      {formatDateTime(data.startAt, 'Africa/Lagos', !data.allDay)}
                    </div>
                    <div class={groupStyles.groupMeta}>
                      <span class="mono">{data.paymentRef}</span> · {data.attendees.length} people
                    </div>
                  </div>
                  <RegistrationBadge status={data.status} />
                </div>
                {profile && data.purpose === 'manage' && (
                  <Button variant="secondary" fullWidth onClick={() => void handleClaim()}>
                    Add to my account
                  </Button>
                )}
                {data.purpose === 'manage' &&
                  data.status !== 'cancelled' &&
                  data.status !== 'expired' &&
                  Date.now() < data.startAt && (
                    <Button
                      variant="danger"
                      fullWidth
                      onClick={() => {
                        setCancelAttendee(null);
                        setCancelOpen(true);
                      }}
                    >
                      Cancel entire group
                    </Button>
                  )}
              </section>
            )}

            {data.attendees.map((a) => {
              const ticketCard = (
                <div class="stack-2">
                  <TicketCard
                    ticket={{
                      submissionId: data.submissionId,
                      attendeeId: a.id,
                      number: a.number,
                      paymentRef: data.paymentRef,
                      isGroup: data.isGroup,
                      eventId: data.eventId,
                      familyId: '',
                      code: data.code,
                      slug: data.slug,
                      eventTitle: data.eventTitle,
                      eventStatus: data.eventStatus,
                      occurrenceKey: data.occurrenceKey,
                      startAt: data.startAt,
                      endAt: data.endAt,
                      allDay: data.allDay,
                      venue: data.venue,
                      town: data.town,
                      unitName: data.unitName,
                      attendeeName: a.name,
                      gender: a.gender,
                      ageGroup: a.ageGroup,
                      status: data.status,
                      attendeeCancelledAt: a.cancelledAt,
                      feeKobo: data.feeKobo,
                      totalDueKobo: data.totalDueKobo,
                      holdExpiresAt: data.holdExpiresAt,
                      viewToken: a.viewToken,
                      lastCheckedAt: data.checkedAt,
                    }}
                  />
                  {data.purpose === 'manage' &&
                    data.isGroup &&
                    !a.cancelledAt &&
                    data.status !== 'cancelled' &&
                    data.status !== 'expired' &&
                    Date.now() < data.startAt && (
                      <Button
                        variant="danger"
                        compact
                        onClick={() => {
                          setCancelAttendee({ id: a.id, name: a.name });
                          setCancelOpen(true);
                        }}
                      >
                        Cancel {a.name}
                      </Button>
                    )}
                </div>
              );

              if (data.attendees.length <= 1) {
                return <div key={a.id}>{ticketCard}</div>;
              }

              return (
                <details
                  key={a.id}
                  open={data.attendees.length <= 3}
                  class={groupStyles.itemDetails}
                >
                  <summary class={groupStyles.itemSummary}>
                    <span>{a.name}</span>
                    <span class={`mono ${groupStyles.groupMeta}`}>{a.number}</span>
                    {a.cancelledAt && <RegistrationBadge status="cancelled" />}
                  </summary>
                  <div class={groupStyles.itemBody}>{ticketCard}</div>
                </details>
              );
            })}

            {data.attendees.length <= 1 && profile && data.purpose === 'manage' && (
              <Button variant="secondary" fullWidth onClick={() => void handleClaim()}>
                Add to my account
              </Button>
            )}

            {data.attendees.length <= 1 &&
              data.purpose === 'manage' &&
              data.status !== 'cancelled' &&
              data.status !== 'expired' &&
              Date.now() < data.startAt && (
                <Button
                  variant="danger"
                  fullWidth
                  onClick={() => {
                    setCancelAttendee(null);
                    setCancelOpen(true);
                  }}
                >
                  {data.isGroup ? 'Cancel entire group' : 'Cancel registration'}
                </Button>
              )}

            <ConfirmDialog
              open={cancelOpen}
              title={cancelAttendee ? `Cancel ${cancelAttendee.name}?` : 'Cancel registration?'}
              message={
                cancelAttendee
                  ? `This cancels ${cancelAttendee.name} from ${data.paymentRef}. If unpaid, the amount due is recalculated automatically.`
                  : `This cancels ${data.paymentRef} for ${data.eventTitle}. Refunds, if any, are arranged offline with the organiser.`
              }
              confirmLabel={cancelAttendee ? 'Cancel attendee' : 'Cancel registration'}
              loading={cancelling}
              dismissLabel={cancelAttendee ? 'Keep attendee' : 'Keep registration'}
              onCancel={() => {
                setCancelOpen(false);
                setCancelAttendee(null);
              }}
              onConfirm={() => void handleCancel()}
            />
          </>
        )}
      </div>
    </div>
  );
}
