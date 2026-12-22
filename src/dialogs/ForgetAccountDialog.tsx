import { useRef } from 'react';

import { useModalDialog } from '../dialog';

export interface ForgetAccountDialogProps {
  open: boolean;
  accountLabel: string;
  affectedCount: number;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** Confirmation before forgetting a remembered destination account rule. */
export function ForgetAccountDialog({
  open,
  accountLabel,
  affectedCount,
  busy = false,
  error,
  onCancel,
  onConfirm,
}: ForgetAccountDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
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
      className="dialog dialog-forget sy-dialog"
      aria-labelledby="forget-account-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="forget-account-title">
        Forget this destination account?
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          <span className="dialog-filename">{accountLabel}</span>
        </p>
        <p>
          {affectedCount > 0
            ? `${plural(affectedCount, 'transfer')} following this rule will need review again. One-time Internal transfer markings on other transfers stay unchanged.`
            : 'This account rule will be removed. No transfers depend on it right now.'}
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
          className="sy-btn sy-btn--danger dialog-btn"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            'Forget account'
          )}
        </button>
      </div>
    </dialog>
  );
}
