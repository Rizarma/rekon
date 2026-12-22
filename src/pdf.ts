import {
  getDocument,
  GlobalWorkerOptions,
  InvalidPDFException,
  PasswordException,
  PDFWorker,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

import type { Page, TextLine, TextRun } from './model';

const isBrowser = typeof window !== 'undefined' && typeof Worker !== 'undefined';

if (isBrowser) {
  GlobalWorkerOptions.workerSrc = workerUrl;
}

// Satu worker lokal dipakai bersama semua berkas. Worker dimuat sejak halaman
// dibuka sehingga membaca PDF tidak memicu permintaan jaringan baru.
let sharedWorker: PDFWorker | undefined;
if (isBrowser) {
  sharedWorker = new PDFWorker();
}

function getSharedWorker(): PDFWorker | undefined {
  return sharedWorker;
}

export type PdfFailureCode = 'locked' | 'invalid';

export class PdfReadError extends Error {
  readonly code: PdfFailureCode;

  constructor(code: PdfFailureCode, message: string) {
    super(message);
    this.name = 'PdfReadError';
    this.code = code;
  }
}

interface PdfTextItemLike {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

interface PositionedItem {
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
}

function isTextItem(item: unknown): item is PdfTextItemLike {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    typeof (item as { str: unknown }).str === 'string'
  );
}

function hasPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024) - 5;
  for (let index = 0; index <= limit; index += 1) {
    if (
      bytes[index] === 0x25 &&
      bytes[index + 1] === 0x50 &&
      bytes[index + 2] === 0x44 &&
      bytes[index + 3] === 0x46 &&
      bytes[index + 4] === 0x2d
    ) {
      return true;
    }
  }
  return false;
}

function classifyError(error: unknown): PdfReadError {
  const name = error instanceof Error ? error.name : '';
  if (error instanceof PasswordException || name === 'PasswordException') {
    return new PdfReadError(
      'locked',
      'This PDF is password-protected. Unlock it, then choose the file again.',
    );
  }
  if (
    error instanceof InvalidPDFException ||
    name === 'InvalidPDFException' ||
    name === 'MissingPDFException' ||
    name === 'FormatError'
  ) {
    return new PdfReadError('invalid', 'The file is damaged or not a valid PDF.');
  }
  return new PdfReadError('invalid', 'The PDF file could not be read.');
}

function buildPage(number: number, width: number, height: number, items: unknown[]): Page {
  const positioned: PositionedItem[] = [];

  for (const item of items) {
    if (!isTextItem(item)) continue;
    const text = item.str.trim();
    if (!text) continue;
    const x = item.transform[4] ?? 0;
    const y = item.transform[5] ?? 0;
    const rawSize =
      item.height > 0 ? item.height : Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0);
    const size = rawSize > 0 ? rawSize : 9;
    const itemWidth = item.width > 0 ? item.width : text.length * size * 0.5;
    positioned.push({ text, x, y, width: itemWidth, size });
  }

  positioned.sort((a, b) => b.y - a.y || a.x - b.x);

  const groups: PositionedItem[][] = [];
  for (const item of positioned) {
    const group = groups[groups.length - 1];
    const anchor = group?.[0];
    const tolerance = Math.max(2.5, (anchor?.size ?? item.size) * 0.35);
    if (group && anchor && Math.abs(item.y - anchor.y) <= tolerance) {
      group.push(item);
      continue;
    }
    groups.push([item]);
  }

  const lines: TextLine[] = groups.map((group) => {
    const sorted = [...group].sort((a, b) => a.x - b.x);
    const runs: TextRun[] = sorted.map((item) => ({
      text: item.text,
      x: item.x,
      width: item.width,
    }));
    let text = '';
    let previous: PositionedItem | undefined;
    for (const item of sorted) {
      if (previous) {
        const gap = item.x - (previous.x + previous.width);
        if (gap > Math.max(previous.size, item.size) * 0.2) text += ' ';
      }
      text += item.text;
      previous = item;
    }
    return { y: sorted[0]?.y ?? 0, text: text.replace(/\s+/g, ' ').trim(), runs };
  });

  return { number, width, height, lines };
}

/**
 * Membaca teks dan koordinat setiap halaman PDF sepenuhnya di memori.
 * Dokumen PDF.js dihancurkan setelah selesai; fungsi ini tidak menyimpan
 * byte maupun isi PDF di penyimpanan apa pun.
 */
export async function extractPdfPages(data: ArrayBuffer): Promise<Page[]> {
  const bytes = new Uint8Array(data);
  if (!hasPdfHeader(bytes)) {
    throw new PdfReadError('invalid', 'The file is damaged or not a valid PDF.');
  }

  const worker = getSharedWorker();
  const loadingTask = getDocument({
    data: bytes,
    useSystemFonts: true,
    disableAutoFetch: true,
    disableStream: true,
    ...(worker ? { worker } : {}),
  });

  let document: Awaited<typeof loadingTask.promise>;
  try {
    document = await loadingTask.promise;
  } catch (error) {
    await loadingTask.destroy().catch(() => undefined);
    throw classifyError(error);
  }

  try {
    const pages: Page[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      pages.push(buildPage(pageNumber, viewport.width, viewport.height, content.items));
      page.cleanup();
    }
    return pages;
  } catch (error) {
    throw classifyError(error);
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

/**
 * Merender satu halaman PDF asli ke kanvas untuk viewer halaman sumber.
 * Hanya berjalan di browser; byte PDF tetap di memori dan tidak pernah disimpan.
 */
export async function renderPdfPageToCanvas(
  data: ArrayBuffer,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  maxWidth: number,
): Promise<{ width: number; height: number }> {
  // Salinan aman: PDF.js memindahkan (detach) buffer ke worker, jadi buffer milik
  // pemanggil tetap utuh meski fungsi ini dipanggil ulang (mis. StrictMode).
  const safeData = data.slice(0);
  const worker = getSharedWorker();
  const loadingTask = getDocument({
    data: new Uint8Array(safeData),
    useSystemFonts: true,
    disableAutoFetch: true,
    disableStream: true,
    ...(worker ? { worker } : {}),
  });

  let document: Awaited<typeof loadingTask.promise>;
  try {
    document = await loadingTask.promise;
  } catch (error) {
    await loadingTask.destroy().catch(() => undefined);
    throw classifyError(error);
  }

  try {
    const page = await document.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const available = maxWidth > 0 ? maxWidth : base.width;
    const scale = Math.max(0.2, available / base.width);
    const ratio = Math.min(
      typeof window === 'undefined' ? 1 : Math.max(1, window.devicePixelRatio || 1),
      2,
    );
    const cssViewport = page.getViewport({ scale });
    const renderViewport = page.getViewport({ scale: scale * ratio });
    canvas.width = Math.max(1, Math.round(renderViewport.width));
    canvas.height = Math.max(1, Math.round(renderViewport.height));
    canvas.style.width = `${Math.round(cssViewport.width)}px`;
    canvas.style.height = `${Math.round(cssViewport.height)}px`;
    await page.render({ canvas, viewport: renderViewport }).promise;
    page.cleanup();
    return { width: Math.round(cssViewport.width), height: Math.round(cssViewport.height) };
  } catch (error) {
    throw classifyError(error);
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}
