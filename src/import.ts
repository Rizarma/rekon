import { isBcaStatement, parseBca } from './adapters/bca';
import { PdfReadError, extractPdfPages } from './pdf';
import { validate } from './validate';
import type { ImportResult, ImportStatus, Statement, Warning, WarningCode } from './model';

function problem(
  fileName: string,
  status: ImportStatus,
  code: WarningCode,
  message: string,
  pageCount?: number,
): ImportResult {
  return {
    fileName,
    status,
    statements: [],
    warnings: [{ code, message, severity: 'error' }],
    ...(pageCount === undefined ? {} : { pageCount }),
  };
}

function warningForStatement(statement: Statement): Warning[] {
  return [...statement.warnings, ...validate(statement)];
}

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

  if (!isBcaStatement(pages)) {
    return problem(
      fileName,
      'unknown',
      'unknown-format',
      'Format laporan belum dikenali sebagai laporan rekening BCA. Tidak ada transaksi yang diambil dari berkas ini.',
      pageCount,
    );
  }

  const statements = parseBca(pages);
  const warnings = statements.flatMap(warningForStatement);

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
    results.push(await readOneFile(file));
  }
  return results;
}
