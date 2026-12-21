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

/** Konfirmasi melupakan aturan rekening tujuan yang diingat. */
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
      className="dialog dialog-forget"
      aria-labelledby="forget-account-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="forget-account-title">
        Lupakan rekening tujuan ini?
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          <span className="dialog-filename">{accountLabel}</span>
        </p>
        <p>
          {affectedCount > 0
            ? `${affectedCount} transfer yang mengikuti aturan ini akan kembali perlu ditinjau. Tanda Transfer internal sekali pada transfer lain tidak berubah.`
            : 'Aturan rekening ini akan dihapus. Belum ada transfer yang bergantung padanya saat ini.'}
        </p>
      </div>
      <div className="dialog-slot" role={error ? 'alert' : undefined}>
        {error && <p className="dialog-error-text">{error}</p>}
      </div>
      <div className="dialog-actions">
        <button
          ref={cancelRef}
          type="button"
          className="btn-ghost dialog-btn"
          onClick={onCancel}
          disabled={busy}
        >
          Batal
        </button>
        <button type="button" className="btn-danger dialog-btn" onClick={onConfirm} disabled={busy}>
          {busy ? (
            <>
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Lupakan rekening'
          )}
        </button>
      </div>
    </dialog>
  );
}
