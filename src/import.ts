import { detectBcaVariant, isBcaStatement, parseBca } from './adapters/bca';
import { goPayAdapter } from './adapters/gopay';
import { goPayJagoAdapter } from './adapters/gopay-jago';
import { gojekAdapter } from './adapters/gojek';
import { gojekHistoryAdapter } from './adapters/gojek-history';
import { jeniusCardAdapter } from './adapters/jenius-cc';
import { jeniusCardBillingAdapter } from './adapters/jenius-cc-billing';
import { jeniusEStatementAdapter } from './adapters/jenius-estatement';
import { jeniusNewAdapter } from './adapters/jenius-new';
import { jeniusOldAdapter } from './adapters/jenius-old';
import { selectAdapter, type StatementAdapter } from './adapters/registry';
import { detectSeaBankVariant, isSeaBankStatement, parseSeaBank } from './adapters/seabank';
import { seaBankKoranAdapter } from './adapters/seabank-koran';
import { PdfReadError, extractPdfPages } from './pdf';
import { sha256Hex } from './sha256';
import { validate } from './validate';
import type { ImportResult, ImportStatus, Page, Statement, Warning, WarningCode } from './model';

/**
 * Daftar adapter yang dikenali berdasarkan isi PDF. Menambah varian laporan baru
 * cukup membuat adapter dan mendaftarkannya di sini tanpa mengubah alur impor.
 */
const ADAPTERS: readonly StatementAdapter[] = [
  {
    id: 'bca',
    label: 'BCA',
    matches: isBcaStatement,
    detectVariant: detectBcaVariant,
    parse: parseBca,
  },
  {
    id: 'seabank-rekening-tabungan',
    label: 'SeaBank',
    matches: isSeaBankStatement,
    detectVariant: detectSeaBankVariant,
    parse: parseSeaBank,
  },
  seaBankKoranAdapter,
  jeniusOldAdapter,
  jeniusNewAdapter,
  jeniusEStatementAdapter,
  jeniusCardAdapter,
  jeniusCardBillingAdapter,
  goPayAdapter,
  goPayJagoAdapter,
  gojekAdapter,
  gojekHistoryAdapter,
];

const SUPPORTED_LABELS = (() => {
  const labels = [...new Set(ADAPTERS.map((adapter) => adapter.label))];
  return labels.length > 1
    ? `${labels.slice(0, -1).join(', ')} dan ${labels[labels.length - 1]}`
    : (labels[0] ?? '');
})();

function ambiguousMessage(labels: string[], variants: string[]): string {
  if (variants.length > 0) {
    return `Varian laporan ${labels.join(' dan ')} tidak dapat dipastikan dari isi berkas karena penanda ${variants.join(' dan ')} ditemukan sekaligus. Berkas dilewati tanpa menebak varian atau angkanya.`;
  }
  return `Laporan ini cocok dengan lebih dari satu penyedia (${labels.join(' dan ')}), sehingga variannya tidak dapat dipastikan dari isi berkas. Berkas dilewati tanpa menebak varian atau angkanya.`;
}

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/**
 * SHA-256 dari byte berkas asli. Memakai Web Crypto bila tersedia dan jatuh ke
 * implementasi sinkron saat konteks tidak aman atau Web Crypto tidak ada.
 */
export async function computeFileFingerprint(buffer: ArrayBuffer): Promise<string> {
  const subtle =
    typeof globalThis.crypto === 'object' && globalThis.crypto !== null
      ? globalThis.crypto.subtle
      : undefined;
  if (subtle && typeof subtle.digest === 'function') {
    try {
      const digest = await subtle.digest('SHA-256', buffer);
      return toHex(new Uint8Array(digest));
    } catch {
      // Web Crypto tidak tersedia untuk konteks ini; pakai fallback sinkron di bawah.
    }
  }
  return sha256Hex(new Uint8Array(buffer));
}

/** SHA-256 teks terekstrak tiap halaman: sidik isi halaman untuk memeriksa kecocokan PDF pilihan ulang. */
export function computePageFingerprints(pages: Page[]): string[] {
  return pages.map((page) =>
    sha256Hex(
      page.lines
        .map((line) => line.text.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n'),
    ),
  );
}

type ResultExtra = Pick<ImportResult, 'fingerprint' | 'pageFingerprints'>;

function problem(
  fileName: string,
  status: ImportStatus,
  code: WarningCode,
  message: string,
  pageCount?: number,
  severity: Warning['severity'] = 'error',
  extra: ResultExtra = {},
): ImportResult {
  return {
    fileName,
    status,
    statements: [],
    warnings: [{ code, message, severity }],
    ...(pageCount === undefined ? {} : { pageCount }),
    ...(extra.fingerprint ? { fingerprint: extra.fingerprint } : {}),
    ...(extra.pageFingerprints ? { pageFingerprints: extra.pageFingerprints } : {}),
  };
}

function warningForStatement(statement: Statement): Warning[] {
  return [...statement.warnings, ...validate(statement)];
}

const OVERFLOW_MESSAGE =
  'Perhitungan nominal berkas ini melebihi batas bilangan bulat aman. Berkas dilewati tanpa menampilkan angka yang dibulatkan; berkas lain tetap dibaca.';

async function readOneFile(file: File): Promise<ImportResult> {
  const fileName = file.name || 'Tanpa nama.pdf';

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return problem(fileName, 'invalid', 'invalid-pdf', 'Berkas tidak dapat dibaca dari perangkat.');
  }

  // Sidik dihitung sebelum ekstraksi karena pdf.js dapat memindahkan buffer ke worker.
  const fingerprint = await computeFileFingerprint(buffer);

  let pages: Page[];
  try {
    pages = await extractPdfPages(buffer);
  } catch (error) {
    if (error instanceof PdfReadError) {
      if (error.code === 'locked') {
        return problem(
          fileName,
          'locked',
          'encrypted-pdf',
          `${error.message} Tidak ada transaksi yang dibaca.`,
          undefined,
          'error',
          { fingerprint },
        );
      }
      return problem(
        fileName,
        'invalid',
        'invalid-pdf',
        `${error.message} Tidak ada transaksi yang dibaca.`,
        undefined,
        'error',
        { fingerprint },
      );
    }
    return problem(
      fileName,
      'invalid',
      'invalid-pdf',
      'Berkas tidak dapat dibaca sebagai PDF. Tidak ada transaksi yang dibaca.',
      undefined,
      'error',
      { fingerprint },
    );
  }

  const pageCount = pages.length;
  if (pageCount === 0) {
    return problem(
      fileName,
      'invalid',
      'invalid-pdf',
      'Berkas PDF tidak memiliki halaman yang dapat dibaca.',
      pageCount,
      'error',
      { fingerprint },
    );
  }

  const pageFingerprints = computePageFingerprints(pages);

  const hasText = pages.some((page) => page.lines.some((line) => line.text.trim().length > 0));
  if (!hasText) {
    return problem(
      fileName,
      'scan',
      'scanned-pdf',
      'PDF ini tidak berisi teks yang bisa dibaca (kemungkinan hasil pindai atau gambar). Rekon belum membaca PDF pindai, jadi tidak ada transaksi yang diambil.',
      pageCount,
      'error',
      { fingerprint, pageFingerprints },
    );
  }

  const selection = selectAdapter(ADAPTERS, pages);
  if (selection.status === 'none') {
    return problem(
      fileName,
      'unknown',
      'unknown-format',
      `Format laporan belum dikenali sebagai laporan rekening ${SUPPORTED_LABELS}. Tidak ada transaksi yang diambil dari berkas ini.`,
      pageCount,
      'error',
      { fingerprint, pageFingerprints },
    );
  }
  if (selection.status === 'ambiguous') {
    return problem(
      fileName,
      'warning',
      'ambiguous-variant',
      ambiguousMessage(selection.labels, selection.variants),
      pageCount,
      'warning',
      { fingerprint, pageFingerprints },
    );
  }

  let statements: Statement[];
  let warnings: Warning[];
  try {
    statements = selection.adapter.parse(pages);
    warnings = statements.flatMap(warningForStatement);
  } catch (error) {
    if (error instanceof RangeError) {
      return problem(
        fileName,
        'warning',
        'amount-overflow',
        OVERFLOW_MESSAGE,
        pageCount,
        'warning',
        { fingerprint, pageFingerprints },
      );
    }
    return problem(
      fileName,
      'invalid',
      'invalid-pdf',
      'Terjadi kendala saat membaca isi berkas ini. Tidak ada transaksi yang diambil dari berkas ini.',
      pageCount,
      'error',
      { fingerprint, pageFingerprints },
    );
  }

  return {
    fileName,
    status: warnings.length > 0 ? 'warning' : 'ok',
    statements,
    warnings,
    pageCount,
    fingerprint,
    pageFingerprints,
  };
}

/**
 * Membaca satu atau banyak berkas berurutan. Kegagalan satu berkas menjadi
 * hasil tersendiri dan tidak menghentikan berkas lain.
 */
export async function readBatch(files: ArrayLike<File>): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    if (!file) continue;
    try {
      results.push(await readOneFile(file));
    } catch (error) {
      const fileName = file.name || 'Tanpa nama.pdf';
      results.push(
        error instanceof RangeError
          ? problem(fileName, 'warning', 'amount-overflow', OVERFLOW_MESSAGE, undefined, 'warning')
          : problem(
              fileName,
              'invalid',
              'invalid-pdf',
              'Terjadi kendala saat membaca berkas ini. Tidak ada transaksi yang diambil dari berkas ini.',
              undefined,
              'error',
            ),
      );
    }
  }
  return results;
}
