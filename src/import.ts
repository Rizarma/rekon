import { detectBcaVariant, isBcaStatement, parseBca } from './adapters/bca';
import { selectAdapter, type StatementAdapter } from './adapters/registry';
import { detectSeaBankVariant, isSeaBankStatement, parseSeaBank } from './adapters/seabank';
import { PdfReadError, extractPdfPages } from './pdf';
import { validate } from './validate';
import type { ImportResult, ImportStatus, Statement, Warning, WarningCode } from './model';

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
];

const SUPPORTED_LABELS = [...new Set(ADAPTERS.map((adapter) => adapter.label))].join(' dan ');

function ambiguousMessage(labels: string[], variants: string[]): string {
  if (variants.length > 0) {
    return `Varian laporan ${labels.join(' dan ')} tidak dapat dipastikan dari isi berkas karena penanda ${variants.join(' dan ')} ditemukan sekaligus. Berkas dilewati tanpa menebak varian atau angkanya.`;
  }
  return `Laporan ini cocok dengan lebih dari satu penyedia (${labels.join(' dan ')}), sehingga variannya tidak dapat dipastikan dari isi berkas. Berkas dilewati tanpa menebak varian atau angkanya.`;
}

function problem(
  fileName: string,
  status: ImportStatus,
  code: WarningCode,
  message: string,
  pageCount?: number,
  severity: Warning['severity'] = 'error',
): ImportResult {
  return {
    fileName,
    status,
    statements: [],
    warnings: [{ code, message, severity }],
    ...(pageCount === undefined ? {} : { pageCount }),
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

  let pages;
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
        );
      }
      return problem(
        fileName,
        'invalid',
        'invalid-pdf',
        `${error.message} Tidak ada transaksi yang dibaca.`,
      );
    }
    return problem(
      fileName,
      'invalid',
      'invalid-pdf',
      'Berkas tidak dapat dibaca sebagai PDF. Tidak ada transaksi yang dibaca.',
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
    );
  }

  const hasText = pages.some((page) => page.lines.some((line) => line.text.trim().length > 0));
  if (!hasText) {
    return problem(
      fileName,
      'scan',
      'scanned-pdf',
      'PDF ini tidak berisi teks yang bisa dibaca (kemungkinan hasil pindai atau gambar). Rekon belum membaca PDF pindai, jadi tidak ada transaksi yang diambil.',
      pageCount,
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
      );
    }
    return problem(
      fileName,
      'invalid',
      'invalid-pdf',
      'Terjadi kendala saat membaca isi berkas ini. Tidak ada transaksi yang diambil dari berkas ini.',
      pageCount,
      'error',
    );
  }

  return {
    fileName,
    status: warnings.length > 0 ? 'warning' : 'ok',
    statements,
    warnings,
    pageCount,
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
