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

/** Konfirmasi sebelum aturan rekening tujuan diingat di browser ini. */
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
      className="dialog dialog-remember"
      aria-labelledby="remember-account-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="remember-account-title">
        Ingat rekening tujuan ini?
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          <span className="dialog-filename">{candidate.destinationLabel}</span>
          {candidate.destinationExternalId && (
            <span className="dialog-subject-meta">ID sumber {candidate.destinationExternalId}</span>
          )}
        </p>
        <p>
          Transfer ini dan transfer lain ke rekening yang sama akan dianggap sebagai Transfer
          internal. Aturan ini tersimpan di browser ini dan bisa dilupakan di Laporan &amp; data.
        </p>
        <p className="dialog-note">
          {pendingCount > 0
            ? `${pendingCount} transfer lain yang belum diputuskan akan ikut dipindahkan.`
            : 'Belum ada transfer lain ke rekening ini di data saat ini.'}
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
        <button
          type="button"
          className="btn-primary dialog-btn"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? (
            <>
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Ingat rekening'
          )}
        </button>
      </div>
    </dialog>
  );
}
