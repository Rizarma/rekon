import { useEffect, useRef, useState, type ChangeEvent } from 'react';

import { useModalDialog } from './dialog';
import { CheckIcon, FileIcon } from './icons';
import { computeFileFingerprint, computePageFingerprints } from './import';
import type { ImportResult } from './model';
import { PdfReadError, extractPdfPages, renderPdfPageToCanvas } from './pdf';

export type PickerCheckState = 'idle' | 'checking' | 'mismatch' | 'unreadable' | 'matched';
type CheckState = PickerCheckState;
type RenderState = 'idle' | 'loading' | 'ready' | 'error';

/** Status slot inside the PDF re-picker dialog. */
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
        <p className="dialog-hint">
          Reading files in this browser only. This file is not uploaded.
        </p>
      )}
      {state === 'checking' && (
        <p className="dialog-hint dialog-hint-checking">
          <span className="spinner spinner-xs" aria-hidden="true" /> Checking file match...
        </p>
      )}
      {state === 'matched' && (
        <p className="dialog-hint dialog-hint-matched" role="status">
          <CheckIcon size={14} /> File matches a saved report.
        </p>
      )}
      {state === 'mismatch' && (
        <div className="dialog-error" role="alert">
          <strong>File does not match</strong>
          <p>
            This file&apos;s contents differ from the saved report, so the source page was not
            opened. Saved data is unchanged.
          </p>
        </div>
      )}
      {state === 'unreadable' && (
        <div className="dialog-error" role="alert">
          <strong>File could not be read</strong>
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

const UNREADABLE_FALLBACK = 'Make sure you choose the original, complete, unlocked report PDF.';

/**
 * "Choose the original PDF again" dialog and source-page viewer. PDF bytes only live in memory
 * while the viewer is open and are never written to storage.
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
    // Always pass a copy: React StrictMode runs the effect twice in dev and PDF.js detaches
    // the buffer handed to its worker, so the original must stay intact.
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
      setUnreadableDetail('The file could not be read from this device.');
      return;
    }

    let outcome: { matched: boolean; pageCount: number };
    try {
      // PDF.js transfers (detaches) the buffer to its worker, so pass a copy to keep
      // the original buffer intact for the page viewer.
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
    ? 'Checking...'
    : checkState === 'mismatch' || checkState === 'unreadable'
      ? 'Choose another file'
      : 'Choose original PDF';

  return (
    <>
      <dialog
        ref={picker.dialogRef}
        className="dialog dialog-picker sy-dialog"
        aria-labelledby="picker-title"
        aria-describedby="picker-body"
        onCancel={picker.onCancel}
        onClick={picker.onClick}
      >
        <div className="dialog-icon" aria-hidden="true">
          <FileIcon size={20} />
        </div>
        <h2 className="dialog-title" id="picker-title">
          Choose the original PDF again
        </h2>
        <div className="dialog-body" id="picker-body">
          <p>
            Source pages are not stored in this browser. Choose{' '}
            <strong className="dialog-filename">{report?.fileName ?? 'report.pdf'}</strong> again to
            open page {request?.page ?? ''}.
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
            aria-label="Choose the original PDF"
            onChange={(event) => void handlePickFile(event)}
          />
          <button
            type="button"
            className="sy-btn dialog-btn"
            onClick={onCloseRequest}
            disabled={pickerBusy}
            ref={pickerCancelRef}
          >
            Cancel
          </button>
          <button
            type="button"
            className="sy-btn sy-btn--primary dialog-btn"
            onClick={() => pickerInputRef.current?.click()}
            disabled={pickerBusy}
          >
            {pickerBusy && <span className="spinner spinner-xs" aria-hidden="true" />}
            {primaryLabel}
          </button>
        </div>
      </dialog>

      <dialog
        ref={viewerModal.dialogRef}
        className="dialog dialog-viewer sy-dialog sy-viewer"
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
              {viewer?.fileName ?? 'Source page'}
            </h2>
            <p className="viewer-status" id="viewer-status">
              <span className="validation validation-ok validation-sm">
                <CheckIcon size={13} /> File matches
              </span>
              <span>
                Page {viewer?.page ?? 1} of {viewer?.pageCount ?? 1}
              </span>
            </p>
          </div>
        </div>
        <div className="viewer-stage" ref={stageRef}>
          {renderState === 'loading' && (
            <p className="viewer-loading" role="status">
              <span className="spinner" aria-hidden="true" /> Loading page...
            </p>
          )}
          {renderState === 'error' && (
            <p className="viewer-error" role="alert">
              Page {viewer?.page ?? 1} could not be displayed from this file. Close this window and
              choose the file again.
            </p>
          )}
          <canvas
            ref={canvasRef}
            className="viewer-canvas"
            style={{ display: renderState === 'ready' ? 'block' : 'none' }}
            aria-label={`Page ${viewer?.page ?? 1} of ${viewer?.pageCount ?? 1} from ${viewer?.fileName ?? 'file'}`}
          />
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="sy-btn dialog-btn"
            onClick={() => setViewer(null)}
            ref={viewerCloseRef}
          >
            Close
          </button>
        </div>
      </dialog>
    </>
  );
}
