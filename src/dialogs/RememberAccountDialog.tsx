import { useRef } from 'react';

import type { TransferCandidate } from '../analysis/ownership';
import { useModalDialog } from '../dialog';

export interface RememberAccountDialogProps {
  open: boolean;
  candidate: TransferCandidate;
  pendingCount: number;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** Confirmation before remembering a destination account rule in this browser. */
export function RememberAccountDialog({
  open,
  candidate,
  pendingCount,
  busy = false,
  error,
  onCancel,
  onConfirm,
}: RememberAccountDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const isVirtualAccount = candidate.destinationKind === 'virtual-account';
  const {
    dialogRef,
    onCancel: handleCancel,
    onClick,
  } = useModalDialog({
    open,
    busy,
    onRequestClose: onCancel,
    initialFocusRef: cancelRef,
  });

  return (
    <dialog
      ref={dialogRef}
      className="dialog dialog-remember sy-dialog"
      aria-labelledby="remember-account-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="remember-account-title">
        {isVirtualAccount ? 'Remember this VA as your own?' : 'Remember this destination account?'}
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          <span className="dialog-filename">{candidate.destinationLabel}</span>
          {candidate.destinationExternalId && (
            <span className="dialog-subject-meta">Source ID {candidate.destinationExternalId}</span>
          )}
        </p>
        <p>
          {isVirtualAccount
            ? 'This virtual account and future payments to the same VA number will be treated as transfers to your own account. Only save this if the VA belongs to your own wallet or account. This rule is saved in this browser and can be forgotten in Sources.'
            : 'This transfer and other transfers to the same account will be treated as internal transfers. This rule is saved in this browser and can be forgotten in Sources.'}
        </p>
        <p className="dialog-note">
          {pendingCount > 0
            ? `${plural(
                pendingCount,
                isVirtualAccount ? 'other undecided payment' : 'other undecided transfer',
              )} will move with it.`
            : isVirtualAccount
              ? 'No other payments to this VA in the current data.'
              : 'No other transfers to this account in the current data.'}
        </p>
      </div>
      <div className="dialog-slot" role={error ? 'alert' : undefined}>
        {error && <p className="dialog-error-text">{error}</p>}
      </div>
      <div className="dialog-actions">
        <button
          ref={cancelRef}
          type="button"
          className="sy-btn dialog-btn"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
        <button
          type="button"
          className="sy-btn sy-btn--primary dialog-btn"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : isVirtualAccount ? (
            'Remember as mine'
          ) : (
            'Remember account'
          )}
        </button>
      </div>
    </dialog>
  );
}
