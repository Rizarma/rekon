import { useRef, useState } from 'react';

import {
  BUILT_IN_CATEGORIES,
  type CategoryResolution,
  type CategorySource,
} from '../analysis/categories';
import type { CanonicalEvent } from '../analysis/events';
import { useModalDialog } from '../dialog';
import { formatUnsignedMoney } from '../model';
import { formatDisplayDate } from '../ui/format';

export interface CategoryDialogProps {
  open: boolean;
  event: CanonicalEvent;
  resolution: CategoryResolution;
  merchantLabel: string | null;
  hasCorrection: boolean;
  otherAffectedCount: number;
  busy?: boolean;
  busyAction?: 'correction' | 'merchant' | 'remove';
  error?: string | null;
  onCancel: () => void;
  onSaveCorrection: (categoryId: string) => void;
  onSaveMerchantRule: (categoryId: string) => void;
  onRemoveCorrection: () => void;
}

const PRIORITY_SOURCES: { id: CategorySource; label: string }[] = [
  { id: 'correction', label: 'Koreksi transaksi' },
  { id: 'merchant-rule', label: 'Aturan merchant' },
  { id: 'default', label: 'Bawaan' },
];

/** Dialog Ubah kategori dengan rantai prioritas dan dua aksi simpan terpisah. */
export function CategoryDialog({
  open,
  event,
  resolution,
  merchantLabel,
  hasCorrection,
  otherAffectedCount,
  busy = false,
  busyAction,
  error,
  onCancel,
  onSaveCorrection,
  onSaveMerchantRule,
  onRemoveCorrection,
}: CategoryDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const [selected, setSelected] = useState(resolution.categoryId);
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
      className="dialog category-dialog"
      aria-labelledby="category-dialog-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="category-dialog-title">
        Ubah kategori
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          {formatDisplayDate(event.date)} · {merchantLabel ?? 'Tanpa nama merchant'} ·{' '}
          {formatUnsignedMoney(event.amount)}
        </p>
        <p className="category-dialog-source">
          Sumber kategori: <strong>{resolution.sourceLabel}</strong>
        </p>
        <div className="priority-strip" aria-label="Prioritas kategori">
          {PRIORITY_SOURCES.map((source, index) => (
            <span className="priority-item" key={source.id}>
              <span
                className={`priority-chip${resolution.source === source.id ? ' is-active' : ''}`}
                aria-current={resolution.source === source.id ? 'true' : undefined}
              >
                {source.label}
              </span>
              {index < PRIORITY_SOURCES.length - 1 && (
                <span className="priority-arrow" aria-hidden="true">
                  →
                </span>
              )}
            </span>
          ))}
        </div>
        <fieldset className="category-fieldset">
          <legend>Pilih kategori</legend>
          <div className="category-options">
            {BUILT_IN_CATEGORIES.map((category) => (
              <label className="category-option" key={category.id}>
                <input
                  type="radio"
                  name="category-choice"
                  value={category.id}
                  checked={selected === category.id}
                  disabled={busy}
                  onChange={() => setSelected(category.id)}
                />
                <span>{category.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {merchantLabel ? (
          <p className="category-rule-help">
            Gunakan Kategori ini untuk transaksi dari merchant yang sama. Koreksi pada masing-masing
            transaksi tetap diutamakan.
          </p>
        ) : (
          <p className="category-rule-help">
            Aturan merchant tidak tersedia karena nama merchant tidak terbaca.
          </p>
        )}
        {merchantLabel && otherAffectedCount > 0 && (
          <p className="category-rule-count">
            Berlaku untuk {otherAffectedCount} transaksi lain di merchant ini (semua bulan) yang
            belum punya koreksi khusus.
          </p>
        )}
        {merchantLabel && hasCorrection && (
          <p className="category-rule-count">
            Koreksi khusus transaksi ini akan dilepas agar mengikuti aturan baru.
          </p>
        )}
      </div>
      <div className="dialog-slot" role={error ? 'alert' : undefined}>
        {error && <p className="dialog-error-text">{error}</p>}
      </div>
      <div className="dialog-actions category-dialog-actions">
        <div className="dialog-actions-left">
          {hasCorrection && (
            <button
              type="button"
              className="btn-danger-quiet"
              onClick={onRemoveCorrection}
              disabled={busy}
            >
              {busy && busyAction === 'remove' ? 'Menyimpan...' : 'Hapus koreksi khusus'}
            </button>
          )}
        </div>
        <div className="dialog-actions-right">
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
            className="btn-ghost category-rule-save"
            onClick={() => onSaveMerchantRule(selected)}
            disabled={busy || !merchantLabel || !selected}
          >
            {busy && busyAction === 'merchant' ? (
              <>
                <span className="spinner spinner-xs" aria-hidden="true" /> Menyimpan...
              </>
            ) : (
              'Simpan aturan merchant'
            )}
          </button>
          <button
            type="button"
            className="btn-primary dialog-btn"
            onClick={() => onSaveCorrection(selected)}
            disabled={busy || !selected}
          >
            {busy && busyAction === 'correction' ? (
              <>
                <span className="spinner spinner-xs spinner-light" aria-hidden="true" />{' '}
                Menyimpan...
              </>
            ) : (
              'Simpan untuk transaksi ini'
            )}
          </button>
        </div>
      </div>
    </dialog>
  );
}
