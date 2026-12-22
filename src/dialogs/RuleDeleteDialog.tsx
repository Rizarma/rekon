import { useRef } from 'react';

import { useModalDialog } from '../dialog';

export interface RuleDeleteDialogProps {
  open: boolean;
  subjectLabel: string;
  affectedCount: number;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** Confirmation before deleting a saved merchant rule. */
export function RuleDeleteDialog({
  open,
  subjectLabel,
  affectedCount,
  busy = false,
  error,
  onCancel,
  onConfirm,
}: RuleDeleteDialogProps) {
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
      className="dialog rule-delete-dialog sy-dialog"
      aria-labelledby="rule-delete-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="rule-delete-title">
        Delete merchant rule?
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          <span className="dialog-filename">{subjectLabel}</span>
        </p>
        <p>
          {affectedCount > 0
            ? `${plural(affectedCount, 'transaction')} using this rule will fall back to their own corrections or the default Category.`
            : 'No transactions are using this rule right now.'}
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
              <span className="spinner spinner-xs" aria-hidden="true" /> Deleting...
            </>
          ) : (
            'Delete rule'
          )}
        </button>
      </div>
    </dialog>
  );
}
