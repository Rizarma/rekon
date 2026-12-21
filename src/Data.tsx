import { useEffect, useRef, useState } from 'react';

import { useModalDialog } from './dialog';
import { ArchiveIcon, CheckIcon, TrashIcon, WarningIcon } from './icons';

export type StorageStatus = 'loading' | 'ready' | 'unavailable';

function formatSavedTimestamp(iso: string | undefined): string {
  if (!iso) return 'Tidak tersedia';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Tidak tersedia';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}, ${pad(date.getHours())}.${pad(date.getMinutes())}`;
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

/** Panel "Data tersimpan di browser ini": selalu dirender, juga saat kosong. */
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
  const unsavedText = `${unsavedReports} laporan belum tersimpan`;
  const lastSavedText = lastSavedAt
    ? `Terakhir disimpan ${formatSavedTimestamp(lastSavedAt)}`
    : null;
  const clearReason = loading
    ? 'Tunggu pemeriksaan data tersimpan selesai.'
    : unavailable
      ? 'Penyimpanan browser tidak tersedia di jendela ini.'
      : busy
        ? 'Tunggu proses selesai.'
        : empty
          ? 'Belum ada data tersimpan untuk dihapus.'
          : undefined;

  return (
    <section className="storage-panel" aria-labelledby="storage-title">
      <div className="storage-head">
        <span className="storage-mark" aria-hidden="true">
          <ArchiveIcon />
        </span>
        <div className="storage-copy">
          <h2 className="storage-title" id="storage-title" tabIndex={-1}>
            Data tersimpan di browser ini
          </h2>
          <p className="storage-counts" id="storage-counts" aria-live="polite">
            {loading && (
              <span className="storage-counts-line">
                <span className="spinner spinner-xs" aria-hidden="true" /> Memeriksa data tersimpan…
              </span>
            )}
            {unavailable && (
              <span className="storage-counts-line">
                Penyimpanan browser tidak tersedia di jendela ini. Hasil impor hanya bertahan sampai
                halaman ditutup.
              </span>
            )}
            {status === 'ready' && persistedReports === 0 && (
              <>
                <span className="storage-counts-line">
                  Belum ada data tersimpan.
                  {unsavedReports > 0 && <span className="storage-unsaved"> · {unsavedText}</span>}
                </span>
                <span className="storage-counts-sub">
                  Hasil impor akan tersimpan otomatis di browser ini.
                </span>
              </>
            )}
            {status === 'ready' && persistedReports > 0 && (
              <>
                <span className="storage-counts-line">
                  {persistedReports} laporan · {persistedTransactions} transaksi
                  {unsavedReports > 0 && <span className="storage-unsaved"> · {unsavedText}</span>}
                </span>
                {lastSavedText && <span className="storage-counts-sub">{lastSavedText}</span>}
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          className="btn-danger-quiet storage-action"
          onClick={onRequestClearAll}
          disabled={clearDisabled}
          aria-describedby={clearDisabled ? 'storage-counts' : undefined}
          title={clearReason}
        >
          <TrashIcon size={14} />
          Hapus semua data
        </button>
      </div>
      <p className="storage-scope">
        Rekon menyimpan data di browser ini untuk alamat situs yang sedang dibuka. Bila Anda membuka
        Rekon lewat alamat lain, browser lain, atau perangkat lain, datanya tidak ikut terbawa.
        Tidak ada akun dan tidak ada unggahan PDF.
      </p>
      <details className="storage-details">
        <summary>Rincian penyimpanan</summary>
        <ul>
          <li>
            Yang disimpan: hasil pembacaan laporan (transaksi, saldo, nama berkas, nomor halaman
            sumber), aturan, koreksi, dan catatan berkas yang sudah pernah diimpor. Tempatnya di
            penyimpanan lokal browser ini (IndexedDB).
          </li>
          <li>
            Yang tidak disimpan: berkas PDF asli. PDF hanya dibaca di perangkat ini, tidak pernah
            diunggah, dan perlu dipilih ulang bila Anda ingin membuka halaman sumber.
          </li>
          <li>
            Data terikat pada browser dan alamat situs ini. Data tidak ikut pindah bila Anda membuka
            Rekon dari alamat lain, memakai browser atau perangkat lain, atau memakai mode privat.
            Membersihkan data situs di browser juga menghapus data ini.
          </li>
          <li>
            Tidak ada akun, tidak ada sinkronisasi antarperangkat, dan tidak ada cadangan di server.
          </li>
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

/** Dialog konfirmasi hapus satu laporan (native <dialog>, fokus awal di Batal). */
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
      className="dialog dialog-danger"
      aria-labelledby="delete-report-title"
      aria-describedby="delete-report-body"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <div className="dialog-icon dialog-icon-danger" aria-hidden="true">
        <TrashIcon size={20} />
      </div>
      <h2 className="dialog-title" id="delete-report-title">
        Hapus laporan ini?
      </h2>
      <div className="dialog-body" id="delete-report-body">
        <p className="dialog-subject">
          <span className="dialog-filename">{fileName}</span>
          <span className="dialog-subject-meta">{meta}</span>
        </p>
        <p>
          Laporan ini dan semua transaksinya akan dihapus dari browser ini. Tindakan ini tidak bisa
          dibatalkan.
        </p>
        {impact && impact.length > 0 && (
          <div className="dialog-list">
            <p className="dialog-list-title">Dampak ke laporan ini</p>
            <ul>
              {impact.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="dialog-note">
          Bila ada transaksi yang juga tercatat di laporan lain, transaksi itu tetap dipertahankan
          dan ringkasan dihitung ulang.
        </p>
      </div>
      <div className="dialog-slot" role={error ? 'alert' : undefined}>
        {error && <p className="dialog-error-text">{error}</p>}
      </div>
      <div className="dialog-actions">
        <button
          type="button"
          className="btn-ghost dialog-btn"
          onClick={onCancel}
          disabled={busy}
          ref={cancelRef}
        >
          Batal
        </button>
        <button type="button" className="btn-danger dialog-btn" onClick={onConfirm} disabled={busy}>
          {busy ? (
            <>
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" /> Menghapus…
            </>
          ) : (
            'Hapus laporan'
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

/** Dialog konfirmasi hapus semua data; tombol destruktif aktif hanya setelah centang. */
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
      className="dialog dialog-danger"
      aria-labelledby="delete-all-title"
      aria-describedby="delete-all-body"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <div className="dialog-icon dialog-icon-danger" aria-hidden="true">
        <TrashIcon size={20} />
      </div>
      <h2 className="dialog-title" id="delete-all-title">
        Hapus semua data Rekon?
      </h2>
      <div className="dialog-body" id="delete-all-body">
        <p>
          Semua yang tampil dan tersimpan di browser ini akan dihapus dan tidak bisa dikembalikan:
        </p>
        <ul className="dialog-list">
          {reportCount > 0 && (
            <li>
              {reportCount} laporan berisi {transactionCount} transaksi
            </li>
          )}
          {unsavedCount > 0 && <li>{unsavedCount} laporan sesi ini yang belum tersimpan</li>}
          {hasRules && <li>Semua aturan dan koreksi yang tersimpan</li>}
          {!hasAnything && <li>Tidak ada data tersimpan yang perlu dihapus</li>}
        </ul>
        <p className="dialog-note">
          Rekon tidak punya salinan di server. PDF asli di perangkat Anda tidak ikut terhapus.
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
        <span className="check-label">Saya paham, data ini tidak bisa dikembalikan</span>
      </label>
      <div className="dialog-slot" role={error ? 'alert' : undefined}>
        {error && <p className="dialog-error-text">{error}</p>}
      </div>
      <div className="dialog-actions">
        <button
          type="button"
          className="btn-ghost dialog-btn"
          onClick={onCancel}
          disabled={busy}
          ref={cancelRef}
        >
          Batal
        </button>
        <button
          type="button"
          className="btn-danger dialog-btn"
          onClick={onConfirm}
          disabled={busy || !checked}
        >
          {busy ? (
            <>
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" /> Menghapus…
            </>
          ) : (
            'Hapus semua data'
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

/** Alertdialog kegagalan simpan: kuota penuh atau kegagalan IndexedDB lain. */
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
  const title = variant === 'quota' ? 'Ruang penyimpanan browser penuh' : 'Hasil belum tersimpan';

  return (
    <dialog
      ref={dialogRef}
      className="dialog dialog-warning"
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
              Hasil impor yang baru sudah dibaca, tetapi belum bisa disimpan karena ruang
              penyimpanan browser ini penuh.
            </p>
            <p>
              <strong>
                Data yang sudah tersimpan sebelumnya tetap utuh dan tidak berubah. Hasil yang baru
                belum tersimpan dan akan hilang bila halaman ditutup.
              </strong>
            </p>
            <ol className="dialog-steps">
              <li>
                Hapus beberapa laporan lama lewat tombol Hapus laporan, lalu Rekon akan mencoba
                menyimpan lagi secara otomatis. Anda juga bisa memilih Coba simpan lagi.
              </li>
            </ol>
          </>
        ) : (
          <>
            <p>
              Hasil impor yang baru sudah dibaca, tetapi belum bisa disimpan di browser ini. Data
              yang sudah tersimpan sebelumnya tetap utuh dan tidak berubah. Hasil yang baru akan
              hilang bila halaman ditutup.
            </p>
            <ol className="dialog-steps">
              <li>Pilih Coba simpan lagi untuk mencoba ulang.</li>
            </ol>
          </>
        )}
        {unsavedCount > 0 && (
          <p className="dialog-count">{unsavedCount} laporan belum tersimpan.</p>
        )}
      </div>
      <div className="dialog-actions">
        <button
          type="button"
          className="btn-ghost dialog-btn"
          onClick={onDismiss}
          disabled={busy}
          ref={dismissRef}
        >
          Mengerti
        </button>
        <button type="button" className="btn-primary dialog-btn" onClick={onRetry} disabled={busy}>
          Coba simpan lagi
        </button>
      </div>
    </dialog>
  );
}
