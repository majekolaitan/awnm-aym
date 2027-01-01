import type { ManagedEvent } from '@shared/types';
import { Field, TextInput } from '../../../components/Field';
import { ConfirmDialog } from '../../../components/Sheet';

interface Props {
  status: ManagedEvent['status'];
  preHideStatus: ManagedEvent['preHideStatus'];
  targetOccKey: string;
  deleteOpen: boolean;
  actionBusy: boolean;
  setDeleteOpen: (open: boolean) => void;
  occCancelOpen: boolean;
  setOccCancelOpen: (open: boolean) => void;
  occCancelReason: string;
  setOccCancelReason: (value: string) => void;
  cancelOpen: boolean;
  setCancelOpen: (open: boolean) => void;
  cancelReason: string;
  setCancelReason: (value: string) => void;
  hideOpen: boolean;
  setHideOpen: (open: boolean) => void;
  hideReason: string;
  setHideReason: (value: string) => void;
  handleDeleteDraft: () => Promise<void>;
  handleCancelSingleOccurrence: () => Promise<void>;
  handleCancelEvent: () => Promise<void>;
  handleToggleHide: () => Promise<void>;
}

export function EventActionDialogs({
  status,
  preHideStatus,
  targetOccKey,
  actionBusy,
  deleteOpen,
  setDeleteOpen,
  occCancelOpen,
  setOccCancelOpen,
  occCancelReason,
  setOccCancelReason,
  cancelOpen,
  setCancelOpen,
  cancelReason,
  setCancelReason,
  hideOpen,
  setHideOpen,
  hideReason,
  setHideReason,
  handleDeleteDraft,
  handleCancelSingleOccurrence,
  handleCancelEvent,
  handleToggleHide,
}: Props) {
  const unhideMessage =
    preHideStatus === 'published'
      ? 'Restoring makes this event visible again and gives unpaid registrations a fresh full payment hold.'
      : preHideStatus === 'draft'
        ? 'This event will be restored as a draft.'
        : preHideStatus === 'cancelled'
          ? 'This event will be restored as cancelled.'
          : 'This event will be restored to its previous status.';
  return (
    <>
      <ConfirmDialog
        open={deleteOpen}
        title="Delete this draft?"
        message="This draft has not been published and will be permanently removed."
        confirmLabel="Delete draft"
        loading={actionBusy}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void handleDeleteDraft()}
      />

      <ConfirmDialog
        open={occCancelOpen}
        title="Cancel this occurrence?"
        message={`Cancelling ${targetOccKey.slice(0, 10)} notifies its registrants and leaves all other dates unchanged.`}
        confirmLabel="Cancel date"
        loading={actionBusy}
        onCancel={() => setOccCancelOpen(false)}
        onConfirm={() => void handleCancelSingleOccurrence()}
      >
        <Field id="occ-cancel-reason" label="Reason">
          <TextInput
            id="occ-cancel-reason"
            placeholder="No AY this week: Camp Meeting"
            value={occCancelReason}
            onInput={(e) => setOccCancelReason((e.currentTarget as HTMLInputElement).value)}
          />
        </Field>
      </ConfirmDialog>

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel this event?"
        message="Cancelling cannot be reversed. All live registrations will be cancelled and people will be notified."
        confirmLabel="Cancel event"
        loading={actionBusy}
        onCancel={() => setCancelOpen(false)}
        onConfirm={() => void handleCancelEvent()}
      >
        <Field id="cancel-reason" label="Reason">
          <TextInput
            id="cancel-reason"
            value={cancelReason}
            onInput={(e) => setCancelReason((e.currentTarget as HTMLInputElement).value)}
          />
        </Field>
      </ConfirmDialog>

      <ConfirmDialog
        open={hideOpen}
        title={status === 'hidden' ? 'Unhide event?' : 'Hide event?'}
        message={
          status === 'hidden'
            ? unhideMessage
            : 'Hiding closes registration and pauses reminders and payment holds.'
        }
        confirmLabel={status === 'hidden' ? 'Unhide event' : 'Hide event'}
        loading={actionBusy}
        danger={status !== 'hidden'}
        onCancel={() => setHideOpen(false)}
        onConfirm={() => void handleToggleHide()}
      >
        {status !== 'hidden' && (
          <Field id="hide-reason" label="Reason (shown to unit leaders)" required>
            <TextInput
              id="hide-reason"
              value={hideReason}
              onInput={(e) => setHideReason((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
        )}
      </ConfirmDialog>
    </>
  );
}