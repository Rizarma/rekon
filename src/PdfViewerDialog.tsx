import { useEffect, useRef, useState, type ChangeEvent } from 'react';

import { useModalDialog } from './dialog';
import { CheckIcon, FileIcon } from './icons';
import { computeFileFingerprint, computePageFingerprints } from './import';
import type { ImportResult } from './model';
import { PdfReadError, extractPdfPages, renderPdfPageToCanvas } from './pdf';

export type PickerCheckState = 'idle' | 'checking' | 'mismatch' | 'unreadable' | 'matched';
type CheckState = PickerCheckState;
type RenderState = 'idle' | 'loading' | 'ready' | 'error';

/** Isi slot status dialog pilih ulang PDF (PK-3 sampai PK-7). */
export function PickerSlot({
  state,
  unreadableDetail,
}: {
  state: PickerCheckState;
  unreadableDetail: string;
}) {
  return (
    <>
      {state === 'idle' && (
        <p className="dialog-hint">Berkas hanya dibaca di browser ini dan tidak diunggah.</p>
      )}
      {state === 'checking' && (
        <p className="dialog-hint dialog-hint-checking">
          <span className="spinner spinner-xs" aria-hidden="true" /> Memeriksa kecocokan berkas…
        </p>
      )}
      {state === 'matched' && (
        <p className="dialog-hint dialog-hint-matched" role="status">
          <CheckIcon size={14} /> Berkas cocok dengan laporan tersimpan.
        </p>
      )}
      {state === 'mismatch' && (
        <div className="dialog-error" role="alert">
          <strong>Berkas tidak cocok</strong>
          <p>
            Isi berkas ini tidak sama dengan laporan yang tersimpan, jadi halaman sumbernya tidak
            dibuka. Data tersimpan tidak berubah.
          </p>
        </div>
      )}
      {state === 'unreadable' && (
        <div className="dialog-error" role="alert">
          <strong>Berkas tidak bisa dibaca</strong>
          <p>{unreadableDetail || UNREADABLE_FALLBACK}</p>
        </div>
      )}
    </>
  );
}

interface ViewerState {
  fileName: string;
  buffer: ArrayBuffer;
  page: number;
  pageCount: number;
}

export interface PdfSourceDialogsProps {
  request: { entryKey: string; page: number } | null;
  report: { fileName: string; result: ImportResult } | null;
  onCloseRequest: () => void;
}

const UNREADABLE_FALLBACK =
  'Pastikan Anda memilih berkas PDF laporan asli yang utuh dan tidak terkunci.';

/**
 * Dialog "Pilih ulang PDF asli" dan viewer halaman sumber. Byte PDF yang dipilih
 * hanya hidup di memori selama viewer terbuka dan tidak pernah ditulis ke penyimpanan.
 */
export function PdfSourceDialogs({ request, report, onCloseRequest }: PdfSourceDialogsProps) {
  const [checkState, setCheckState] = useState<CheckState>('idle');
  const [unreadableDetail, setUnreadableDetail] = useState('');
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const [renderState, setRenderState] = useState<RenderState>('idle');

  const pickerInputRef = useRef<HTMLInputElement | null>(null);
  const pickerCancelRef = useRef<HTMLButtonElement | null>(null);
  const viewerCloseRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const requestKey = request ? `${request.entryKey}:${request.page}` : null;

  useEffect(() => {
    if (requestKey) {
      setCheckState('idle');
      setUnreadableDetail('');
    }
  }, [requestKey]);

  const picker = useModalDialog({
    open: request !== null,
    busy: checkState === 'checking',
    onRequestClose: onCloseRequest,
    initialFocusRef: pickerCancelRef,
  });

  const viewerModal = useModalDialog({
    open: viewer !== null,
    onRequestClose: () => setViewer(null),
    initialFocusRef: viewerCloseRef,
  });

  useEffect(() => {
    if (!viewer) {
      setRenderState('idle');
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      setRenderState('error');
      return;
    }
    let cancelled = false;
    setRenderState('loading');
    const stageWidth = stageRef.current?.clientWidth ?? 0;
    const availableWidth = Math.max(240, (stageWidth > 0 ? stageWidth : 860) - 24);
    // Selalu kirim salinan: React StrictMode menjalankan effect dua kali di dev dan
    // PDF.js worker men-detach buffer yang diberikan, jadi buffer asli harus utuh.
    renderPdfPageToCanvas(viewer.buffer.slice(0), viewer.page, canvas, availableWidth)
      .then(() => {
        if (!cancelled) setRenderState('ready');
      })
      .catch(() => {
        if (!cancelled) setRenderState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [viewer]);

  const handlePickFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !request || !report) return;
    const { page } = request;
    setCheckState('checking');
    setUnreadableDetail('');

    let buffer: ArrayBuffer;
    try {
      buffer = await file.arrayBuffer();
    } catch {
      setCheckState('unreadable');
      setUnreadableDetail('Berkas tidak bisa dibaca dari perangkat ini.');
      return;
    }

    let outcome: { matched: boolean; pageCount: number };
    try {
      // PDF.js memindahkan (detach) buffer ke worker, jadi berikan salinan agar
      // buffer asli tetap utuh untuk viewer halaman.
      const pages = await extractPdfPages(buffer.slice(0));
      const pageCount = pages.length;
      const storedPages = report.result.pageFingerprints ?? [];
      let matched: boolean;
      if (storedPages.length > 0) {
        const candidate = computePageFingerprints(pages);
        matched =
          candidate.length === storedPages.length &&
          candidate.every((value, index) => value === storedPages[index]);
      } else {
        const storedFingerprint = report.result.fingerprint;
        matched =
          Boolean(storedFingerprint) &&
          (await computeFileFingerprint(buffer)) === storedFingerprint;
      }
      outcome = { matched, pageCount };
    } catch (error) {
      setCheckState('unreadable');
      setUnreadableDetail(error instanceof PdfReadError ? error.message : UNREADABLE_FALLBACK);
      return;
    }

    if (outcome.matched) {
      setCheckState('matched');
      setViewer({ fileName: file.name, buffer, page, pageCount: outcome.pageCount });
      onCloseRequest();
    } else {
      setCheckState('mismatch');
    }
  };

  const pickerBusy = checkState === 'checking';
  const primaryLabel = pickerBusy
    ? 'Memeriksa…'
    : checkState === 'mismatch' || checkState === 'unreadable'
      ? 'Pilih berkas lain'
      : 'Pilih PDF asli';

  return (
    <>
      <dialog
        ref={picker.dialogRef}
        className="dialog dialog-picker"
        aria-labelledby="picker-title"
        aria-describedby="picker-body"
        onCancel={picker.onCancel}
        onClick={picker.onClick}
      >
        <div className="dialog-icon" aria-hidden="true">
          <FileIcon size={20} />
        </div>
        <h2 className="dialog-title" id="picker-title">
          Pilih ulang PDF asli
        </h2>
        <div className="dialog-body" id="picker-body">
          <p>
            Halaman sumber tidak ikut tersimpan di browser ini. Pilih kembali berkas{' '}
            <strong className="dialog-filename">{report?.fileName ?? 'laporan.pdf'}</strong> untuk
            membuka halaman {request?.page ?? ''}.
          </p>
        </div>
        <div className="dialog-slot dialog-slot--picker" aria-live="polite">
          <PickerSlot state={checkState} unreadableDetail={unreadableDetail} />
        </div>
        <div className="dialog-actions">
          <input
            ref={pickerInputRef}
            className="sr-only"
            type="file"
            accept=".pdf,application/pdf"
            tabIndex={-1}
            aria-label="Pilih berkas PDF asli"
            onChange={(event) => void handlePickFile(event)}
          />
          <button
            type="button"
            className="btn-ghost dialog-btn"
            onClick={onCloseRequest}
            disabled={pickerBusy}
            ref={pickerCancelRef}
          >
            Batal
          </button>
          <button
            type="button"
            className="btn-primary dialog-btn"
            onClick={() => pickerInputRef.current?.click()}
            disabled={pickerBusy}
          >
            {pickerBusy && <span className="spinner spinner-xs spinner-light" aria-hidden="true" />}
            {primaryLabel}
          </button>
        </div>
      </dialog>

      <dialog
        ref={viewerModal.dialogRef}
        className="dialog dialog-viewer"
        aria-labelledby="viewer-title"
        aria-describedby="viewer-status"
        onCancel={viewerModal.onCancel}
        onClick={viewerModal.onClick}
      >
        <div className="viewer-head">
          <span className="file-mark" aria-hidden="true">
            <FileIcon size={20} />
          </span>
          <div className="viewer-info">
            <h2 className="dialog-title viewer-filename" id="viewer-title">
              {viewer?.fileName ?? 'Halaman sumber'}
            </h2>
            <p className="viewer-status" id="viewer-status">
              <span className="validation validation-ok validation-sm">
                <CheckIcon size={13} /> Berkas cocok
              </span>
              <span>
                Halaman {viewer?.page ?? 1} dari {viewer?.pageCount ?? 1}
              </span>
            </p>
          </div>
        </div>
        <div className="viewer-stage" ref={stageRef}>
          {renderState === 'loading' && (
            <p className="viewer-loading" role="status">
              <span className="spinner" aria-hidden="true" /> Memuat halaman…
            </p>
          )}
          {renderState === 'error' && (
            <p className="viewer-error" role="alert">
              Halaman {viewer?.page ?? 1} gagal ditampilkan dari berkas ini. Tutup jendela ini lalu
              coba pilih berkas lagi.
            </p>
          )}
          <canvas
            ref={canvasRef}
            className="viewer-canvas"
            style={{ display: renderState === 'ready' ? 'block' : 'none' }}
            aria-label={`Halaman ${viewer?.page ?? 1} dari ${viewer?.fileName ?? 'berkas'}`}
          />
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="btn-ghost dialog-btn"
            onClick={() => setViewer(null)}
            ref={viewerCloseRef}
          >
            Tutup
          </button>
        </div>
      </dialog>
    </>
  );
}
