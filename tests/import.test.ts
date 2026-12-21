import { describe, expect, it } from 'vitest';

import { readBatch } from '../src/import';
import {
  buildBcaStatementPdf,
  buildForeignBankPdf,
  buildImageOnlyPdf,
  buildPdf,
  buildTahapanStatementPdf,
} from './support/pdf-fixture.mjs';

function pdfFile(bytes: Uint8Array, name: string): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], name, { type: 'application/pdf' });
}

function corruptPdf(): File {
  return pdfFile(
    new TextEncoder().encode('ini bukan dokumen PDF, hanya teks sintetis'),
    'rusak.pdf',
  );
}

function containsBinary(value: unknown): boolean {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Blob)
    return true;
  if (Array.isArray(value)) return value.some(containsBinary);
  if (value && typeof value === 'object') return Object.values(value).some(containsBinary);
  return false;
}

describe('readBatch', () => {
  it('memproses satu berkas PDF teks BCA yang namanya diubah bebas berdasarkan isi', async () => {
    const file = pdfFile(buildBcaStatementPdf(), 'laporan-apa-saja.pdf');

    const [result] = await readBatch([file]);

    expect(result).toBeDefined();
    expect(result?.fileName).toBe('laporan-apa-saja.pdf');
    expect(result?.status).toBe('ok');
    expect(result?.pageCount).toBe(2);
    expect(result?.warnings).toEqual([]);
    expect(result?.statements).toHaveLength(1);
    const statement = result?.statements[0];
    expect(statement?.provider).toBe('BCA');
    expect(statement?.rows).toHaveLength(5);
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(132450000);
    expect(statement?.rows.map((row) => row.amount.minor)).toEqual([
      -25000000, -10000000, 50000000, -7550000, 25000000,
    ]);
    const lintasHalaman = statement?.rows[3];
    expect(lintasHalaman).toMatchObject({
      date: '2026-01-05',
      description: 'TRSF E-BANKING DB 0501/WS0003 KETERANGAN LANJUTAN LINTAS HALAMAN',
      kind: 'debit',
      amount: { minor: -7550000, currency: 'IDR' },
      balance: { minor: 107450000, currency: 'IDR' },
      pages: [1, 2],
    });
    expect(statement?.rows[0]).toMatchObject({ date: '2026-01-02', pages: [1] });
    expect(statement?.rows[4]).toMatchObject({ date: '2026-01-06', pages: [2] });
  });

  it('membaca PDF nyata varian REKENING TAHAPAN DD/MM dengan MUTASI DB/kredit, CBG, dan footer ringkasan', async () => {
    const file = pdfFile(buildTahapanStatementPdf(), 'tahapan-november-2026-sintetis.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('ok');
    expect(result?.pageCount).toBe(2);
    expect(result?.warnings).toEqual([]);
    const statement = result?.statements[0];
    expect(statement?.provider).toBe('BCA');
    expect(statement?.variant).toBe('rekening-tahapan');
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(124950000);
    expect(statement?.totals).toEqual({
      credit: { minor: 60000000, currency: 'IDR' },
      debit: { minor: 35050000, currency: 'IDR' },
      transactionCount: 6,
    });
    expect(statement?.rows.map((row) => [row.date, row.kind, row.amount.minor, row.pages])).toEqual(
      [
        ['2026-11-02', 'debit', -25000000, [1]],
        ['2026-11-03', 'debit', -1500000, [1]],
        ['2026-11-04', 'credit', 50000000, [1]],
        ['2026-11-05', 'debit', -7550000, [1, 2]],
        ['2026-11-06', 'credit', 10000000, [2]],
        ['2026-11-07', 'debit', -1000000, [2]],
      ],
    );
    expect(statement?.rows[0]?.description).toBe('TRSF E-BANKING DB 0201/WS0001 REF 123456');
    expect(statement?.rows[3]?.description).toBe(
      'TRSF E-BANKING DB 0501/WS0002 TANGGAL :06/11 KETERANGAN LANJUTAN LINTAS HALAMAN',
    );
  });

  it('menandai total footer varian REKENING TAHAPAN yang tidak cocok sebagai peringatan', async () => {
    const file = pdfFile(
      buildTahapanStatementPdf({ footer: { credit: '999,000.00', count: 9 } }),
      'tahapan-total-salah.pdf',
    );

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(6);
    const codes = result?.warnings.map((warning) => warning.code) ?? [];
    expect(codes).toContain('total-mismatch');
    expect(codes).toContain('count-mismatch');
    const creditWarning = result?.warnings.find(
      (warning) => warning.code === 'total-mismatch' && warning.message.includes('kredit'),
    );
    expect(creditWarning?.message).toContain('Rp999.000,00');
    expect(creditWarning?.message).toContain('Rp600.000,00');
  });

  it('menolak menebak tahun saat PERIODE tidak ada pada varian REKENING TAHAPAN', async () => {
    const file = pdfFile(buildTahapanStatementPdf({ period: null }), 'tahapan-tanpa-periode.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toEqual([]);
    const codes = result?.warnings.map((warning) => warning.code) ?? [];
    expect(codes).toContain('period-missing');
    expect(codes).toContain('no-transactions');
    expect(codes).not.toContain('balance-mismatch');
  });

  it('memverifikasi total footer varian REKENING TAHAPAN walau saldo baris tidak tersedia', async () => {
    const file = pdfFile(
      buildTahapanStatementPdf({ omitBalances: true }),
      'tahapan-tanpa-saldo.pdf',
    );

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(6);
    expect(result?.statements[0]?.openingBalance).toBeUndefined();
    expect(result?.statements[0]?.closingBalance).toBeUndefined();
    expect(result?.warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
  });

  it('melanjutkan batch walau ada file terkunci, pindai, format asing, dan rusak', async () => {
    const valid = pdfFile(buildBcaStatementPdf(), 'valid.pdf');
    const locked = pdfFile(
      buildBcaStatementPdf({ encrypt: { userPassword: 'sandi-sintetis' } }),
      'terkunci.pdf',
    );
    const scan = pdfFile(buildImageOnlyPdf(), 'pindai.pdf');
    const asing = pdfFile(buildForeignBankPdf(), 'bank-lain.pdf');
    const rusak = corruptPdf();

    const results = await readBatch([valid, locked, scan, asing, rusak]);

    expect(results.map((result) => result.status)).toEqual([
      'ok',
      'locked',
      'scan',
      'unknown',
      'invalid',
    ]);
    expect(results.map((result) => result.fileName)).toEqual([
      'valid.pdf',
      'terkunci.pdf',
      'pindai.pdf',
      'bank-lain.pdf',
      'rusak.pdf',
    ]);
    expect(results[0]?.statements[0]?.rows).toHaveLength(5);

    const lockedResult = results[1];
    expect(lockedResult?.statements).toEqual([]);
    expect(lockedResult?.warnings[0]?.code).toBe('encrypted-pdf');
    expect(lockedResult?.warnings[0]?.message.toLowerCase()).toContain('terkunci');

    const scanResult = results[2];
    expect(scanResult?.statements).toEqual([]);
    expect(scanResult?.warnings[0]?.code).toBe('scanned-pdf');
    expect(scanResult?.warnings[0]?.message.toLowerCase()).toContain('pindai');

    const unknownResult = results[3];
    expect(unknownResult?.statements).toEqual([]);
    expect(unknownResult?.warnings[0]?.code).toBe('unknown-format');

    const invalidResult = results[4];
    expect(invalidResult?.statements).toEqual([]);
    expect(invalidResult?.warnings[0]?.code).toBe('invalid-pdf');
  });

  it('menangani PDF rusak yang memiliki header PDF tetapi isinya terpotong', async () => {
    const terpotong = pdfFile(
      new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Type /Catalog'),
      'terpotong.pdf',
    );

    const [result] = await readBatch([terpotong]);

    expect(result?.status).toBe('invalid');
    expect(result?.statements).toEqual([]);
    expect(result?.warnings[0]?.code).toBe('invalid-pdf');
  });

  it('tetap memproses file valid setelah file rusak di urutan pertama', async () => {
    const results = await readBatch([corruptPdf(), pdfFile(buildBcaStatementPdf(), 'valid.pdf')]);

    expect(results.map((result) => result.status)).toEqual(['invalid', 'ok']);
    expect(results[1]?.statements[0]?.rows).toHaveLength(5);
  });

  it('menangani berkas kosong, PDF tanpa penanda laporan BCA, dan nama non-PDF dari isi', async () => {
    const kosong = new File([], 'kosong.pdf', { type: 'application/pdf' });
    const suratBca = pdfFile(
      buildPdf([
        {
          runs: [
            { text: 'PT BANK CENTRAL ASIA Tbk', x: 40, y: 40 },
            { text: 'SURAT KETERANGAN SINTETIS', x: 40, y: 60 },
            { text: 'Bukan laporan rekening, tanpa tabel mutasi.', x: 40, y: 76 },
          ],
        },
      ]),
      'surat.pdf',
    );
    const teksPdf = pdfFile(buildBcaStatementPdf(), 'laporan.txt');

    const results = await readBatch([kosong, suratBca, teksPdf]);

    expect(results.map((result) => result.status)).toEqual(['invalid', 'unknown', 'ok']);
    expect(results[2]?.fileName).toBe('laporan.txt');
  });

  it('menandai selisih saldo sebagai peringatan tanpa membuang transaksi yang terbaca', async () => {
    const file = pdfFile(buildBcaStatementPdf({ closingBalance: '9,999,999.00' }), 'selisih.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(5);
    const mismatch = result?.warnings.find((warning) => warning.code === 'balance-mismatch');
    expect(mismatch).toBeDefined();
    expect(mismatch?.message).toContain('Rp1.324.500,00');
    expect(mismatch?.message).toContain('Rp9.999.999,00');
  });

  it('menandai saldo belum terverifikasi bila laporan tidak memuat saldo, tanpa mengarang nilai', async () => {
    const file = pdfFile(buildBcaStatementPdf({ omitBalances: true }), 'tanpa-saldo.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(3);
    expect(result?.statements[0]?.openingBalance).toBeUndefined();
    expect(result?.statements[0]?.closingBalance).toBeUndefined();
    expect(result?.statements[0]?.rows.every((row) => row.balance === undefined)).toBe(true);
    expect(result?.warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
    expect(result?.warnings[0]?.message.toLowerCase()).toContain('belum dapat dilakukan');
  });

  it('tidak mengembalikan byte PDF atau dokumen apa pun dari hasil impor', async () => {
    const [result] = await readBatch([pdfFile(buildBcaStatementPdf(), 'valid.pdf')]);

    expect(containsBinary(result)).toBe(false);
    expect(JSON.stringify(result)).not.toContain('%PDF');
    expect(Object.keys(result ?? {})).toEqual([
      'fileName',
      'status',
      'statements',
      'warnings',
      'pageCount',
    ]);
  });

  it('mengembalikan daftar kosong untuk batch kosong', async () => {
    await expect(readBatch([])).resolves.toEqual([]);
  });
});
