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

/** Konfirmasi hapus aturan merchant tersimpan. */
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
      className="dialog rule-delete-dialog"
      aria-labelledby="rule-delete-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="rule-delete-title">
        Hapus aturan merchant?
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          <span className="dialog-filename">{subjectLabel}</span>
        </p>
        <p>
          {affectedCount > 0
            ? `${affectedCount} transaksi yang memakai aturan ini akan kembali ke koreksi khusus masing-masing atau Kategori bawaan.`
            : 'Aturan ini tidak sedang dipakai transaksi mana pun.'}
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
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" /> Menghapus...
            </>
          ) : (
            'Hapus aturan'
          )}
        </button>
      </div>
    </dialog>
  );
}
