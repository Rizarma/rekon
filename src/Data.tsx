import { useEffect, useRef, useState } from 'react';

import { useModalDialog } from './dialog';
import { ArchiveIcon, CheckIcon, TrashIcon, WarningIcon } from './icons';

export type StorageStatus = 'loading' | 'ready' | 'unavailable';

function formatSavedTimestamp(iso: string | undefined): string {
  if (!iso) return 'Not available';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not available';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}, ${pad(date.getHours())}.${pad(date.getMinutes())}`;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export interface StoragePanelProps {
  status: StorageStatus;
  persistedReports: number;
  persistedTransactions: number;
  unsavedReports: number;
  lastSavedAt?: string;
  hasRules: boolean;
  busy?: boolean;
  onRequestClearAll: () => void;
}

/** "Stored in this browser" panel: always rendered, including when empty. */
export function StoragePanel({
  status,
  persistedReports,
  persistedTransactions,
  unsavedReports,
  lastSavedAt,
  hasRules,
  busy = false,
  onRequestClearAll,
}: StoragePanelProps) {
  const unavailable = status === 'unavailable';
  const loading = status === 'loading';
  const empty = persistedReports === 0 && unsavedReports === 0 && !hasRules;
  const clearDisabled = loading || unavailable || busy || empty;
  const unsavedText = `${plural(unsavedReports, 'report')} not saved`;
  const lastSavedText = lastSavedAt ? `Last saved ${formatSavedTimestamp(lastSavedAt)}` : null;
  const clearReason = loading
    ? 'Wait for the stored data check to finish.'
    : unavailable
      ? 'Browser storage is unavailable in this window.'
      : busy
        ? 'Wait for the current process to finish.'
        : empty
          ? 'There is no stored data to delete yet.'
          : undefined;

  return (
    <section className="storage-panel sy-panel sy-storage" aria-labelledby="storage-title">
      <div className="storage-head">
        <span className="storage-mark" aria-hidden="true">
          <ArchiveIcon />
        </span>
        <div className="storage-copy">
          <h2 className="storage-title" id="storage-title" tabIndex={-1}>
            Stored in this browser
          </h2>
          <p className="storage-counts" id="storage-counts" aria-live="polite">
            {loading && (
              <span className="storage-counts-line">
                <span className="spinner spinner-xs" aria-hidden="true" /> Checking stored data...
              </span>
            )}
            {unavailable && (
              <span className="storage-counts-line">
                Browser storage is unavailable in this window. Imported results last only until this
                page closes.
              </span>
            )}
            {status === 'ready' && persistedReports === 0 && (
              <>
                <span className="storage-counts-line">
                  No stored data yet.
                  {unsavedReports > 0 && <span className="storage-unsaved"> · {unsavedText}</span>}
                </span>
                <span className="storage-counts-sub">
                  Imported results are saved automatically in this browser.
                </span>
              </>
            )}
            {status === 'ready' && persistedReports > 0 && (
              <>
                <span className="storage-counts-line">
                  {plural(persistedReports, 'report')} ·{' '}
                  {plural(persistedTransactions, 'transaction')}
                  {unsavedReports > 0 && <span className="storage-unsaved"> · {unsavedText}</span>}
                </span>
                {lastSavedText && <span className="storage-counts-sub">{lastSavedText}</span>}
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          className="sy-btn sy-btn--danger-quiet storage-action"
          onClick={onRequestClearAll}
          disabled={clearDisabled}
          aria-describedby={clearDisabled ? 'storage-counts' : undefined}
          title={clearReason}
        >
          <TrashIcon size={14} />
          Clear all data
        </button>
      </div>
      <p className="storage-scope">
        Rekon stores data in this browser for the address currently open. Opening Rekon from another
        address, browser, or device does not bring the data along. There are no accounts and no PDF
        uploads.
      </p>
      <details className="storage-details">
        <summary>Storage details</summary>
        <ul>
          <li>
            Stored: report results (transactions, balances, file names, source page numbers), rules,
            corrections, and records of files already imported. They live in this browser&apos;s
            local storage (IndexedDB).
          </li>
          <li>
            Not stored: original PDF files. PDFs are read only on this device, never uploaded, and
            must be selected again to open source pages.
          </li>
          <li>
            Data is tied to this browser and site address. It does not move when you open Rekon from
            another address, use another browser or device, or use private mode. Clearing site data
            in your browser also deletes it.
          </li>
          <li>No accounts, no cross-device sync, and no server backup.</li>
        </ul>
      </details>
    </section>
  );
}

export interface DeleteReportDialogProps {
  open: boolean;
  busy?: boolean;
  fileName: string;
  meta: string;
  impact?: string[];
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Delete-one-report confirmation (native dialog, initial focus on Cancel). */
export function DeleteReportDialog({
  open,
  busy = false,
  fileName,
  meta,
  impact,
  error,
  onCancel,
  onConfirm,
}: DeleteReportDialogProps) {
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
      className="dialog dialog-danger sy-dialog"
      aria-labelledby="delete-report-title"
      aria-describedby="delete-report-body"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <div className="dialog-icon dialog-icon-danger" aria-hidden="true">
        <TrashIcon size={20} />
      </div>
      <h2 className="dialog-title" id="delete-report-title">
        Delete this report?
      </h2>
      <div className="dialog-body" id="delete-report-body">
        <p className="dialog-subject">
          <span className="dialog-filename">{fileName}</span>
          <span className="dialog-subject-meta">{meta}</span>
        </p>
        <p>
          This report and all its transactions will be deleted from this browser. This action cannot
          be undone.
        </p>
        {impact && impact.length > 0 && (
          <div className="dialog-list">
            <p className="dialog-list-title">Impact on this report</p>
            <ul>
              {impact.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="dialog-note">
          Any transaction also recorded in another report is kept, and summaries are recalculated.
        </p>
      </div>
      <div className="dialog-slot" role={error ? 'alert' : undefined}>
        {error && <p className="dialog-error-text">{error}</p>}
      </div>
      <div className="dialog-actions">
        <button
          type="button"
          className="sy-btn dialog-btn"
          onClick={onCancel}
          disabled={busy}
          ref={cancelRef}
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
            'Delete report'
          )}
        </button>
      </div>
    </dialog>
  );
}

export interface DeleteAllDialogProps {
  open: boolean;
  busy?: boolean;
  reportCount: number;
  transactionCount: number;
  unsavedCount: number;
  hasRules: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Delete-all confirmation; destructive button stays disabled until checked. */
export function DeleteAllDialog({
  open,
  busy = false,
  reportCount,
  transactionCount,
  unsavedCount,
  hasRules,
  error,
  onCancel,
  onConfirm,
}: DeleteAllDialogProps) {
  const [checked, setChecked] = useState(false);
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

  useEffect(() => {
    if (!open) setChecked(false);
  }, [open]);

  const hasAnything = reportCount > 0 || unsavedCount > 0 || hasRules;

  return (
    <dialog
      ref={dialogRef}
      className="dialog dialog-danger sy-dialog"
      aria-labelledby="delete-all-title"
      aria-describedby="delete-all-body"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <div className="dialog-icon dialog-icon-danger" aria-hidden="true">
        <TrashIcon size={20} />
      </div>
      <h2 className="dialog-title" id="delete-all-title">
        Delete all Rekon data?
      </h2>
      <div className="dialog-body" id="delete-all-body">
        <p>Everything shown and stored in this browser will be deleted and cannot be restored:</p>
        <ul className="dialog-list">
          {reportCount > 0 && (
            <li>
              {plural(reportCount, 'report')} with {plural(transactionCount, 'transaction')}
            </li>
          )}
          {unsavedCount > 0 && <li>{plural(unsavedCount, 'unsaved report')} from this session</li>}
          {hasRules && <li>All saved rules and corrections</li>}
          {!hasAnything && <li>No stored data to delete</li>}
        </ul>
        <p className="dialog-note">
          Rekon has no copy on a server. Original PDFs on your device are not deleted.
        </p>
      </div>
      <label className="check">
        <input
          type="checkbox"
          className="check-input"
          checked={checked}
          disabled={busy}
          onChange={(event) => setChecked(event.target.checked)}
        />
        <span className="check-box" aria-hidden="true">
          <CheckIcon size={14} />
        </span>
        <span className="check-label">I understand this data cannot be restored</span>
      </label>
      <div className="dialog-slot" role={error ? 'alert' : undefined}>
        {error && <p className="dialog-error-text">{error}</p>}
      </div>
      <div className="dialog-actions">
        <button
          type="button"
          className="sy-btn dialog-btn"
          onClick={onCancel}
          disabled={busy}
          ref={cancelRef}
        >
          Cancel
        </button>
        <button
          type="button"
          className="sy-btn sy-btn--danger dialog-btn"
          onClick={onConfirm}
          disabled={busy || !checked}
        >
          {busy ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Deleting...
            </>
          ) : (
            'Delete all data'
          )}
        </button>
      </div>
    </dialog>
  );
}

export interface QuotaDialogProps {
  open: boolean;
  variant: 'quota' | 'other';
  unsavedCount: number;
  busy?: boolean;
  onDismiss: () => void;
  onRetry: () => void;
}

/** Save-failure alertdialog: full storage quota or another IndexedDB failure. */
export function QuotaDialog({
  open,
  variant,
  unsavedCount,
  busy = false,
  onDismiss,
  onRetry,
}: QuotaDialogProps) {
  const dismissRef = useRef<HTMLButtonElement | null>(null);
  const {
    dialogRef,
    onCancel: handleCancel,
    onClick,
  } = useModalDialog({
    open,
    onRequestClose: onDismiss,
    initialFocusRef: dismissRef,
  });
  const title = variant === 'quota' ? 'Browser storage is full' : 'Results not saved yet';

  return (
    <dialog
      ref={dialogRef}
      className="dialog dialog-warning sy-dialog"
      role="alertdialog"
      aria-labelledby="quota-title"
      aria-describedby="quota-body"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <div className="dialog-icon dialog-icon-warning" aria-hidden="true">
        <WarningIcon size={22} />
      </div>
      <h2 className="dialog-title" id="quota-title">
        {title}
      </h2>
      <div className="dialog-body" id="quota-body">
        {variant === 'quota' ? (
          <>
            <p>
              The new import was read, but could not be saved because this browser&apos;s storage is
              full.
            </p>
            <p>
              <strong>
                Previously saved data is unchanged. The new results are not saved and will be lost
                when this page closes.
              </strong>
            </p>
            <ol className="dialog-steps">
              <li>
                Delete some older reports with Delete report, and Rekon will try saving again
                automatically. You can also choose Try saving again.
              </li>
            </ol>
          </>
        ) : (
          <>
            <p>
              The new import was read, but could not be saved in this browser. Previously saved data
              is unchanged. The new results will be lost when this page closes.
            </p>
            <ol className="dialog-steps">
              <li>Choose Try saving again to retry.</li>
            </ol>
          </>
        )}
        {unsavedCount > 0 && (
          <p className="dialog-count">{plural(unsavedCount, 'report')} not saved yet.</p>
        )}
      </div>
      <div className="dialog-actions">
        <button
          type="button"
          className="sy-btn dialog-btn"
          onClick={onDismiss}
          disabled={busy}
          ref={dismissRef}
        >
          Got it
        </button>
        <button
          type="button"
          className="sy-btn sy-btn--primary dialog-btn"
          onClick={onRetry}
          disabled={busy}
        >
          Try saving again
        </button>
      </div>
    </dialog>
  );
}
