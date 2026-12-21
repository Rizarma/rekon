import { describe, expect, it } from 'vitest';

import { readBatch } from '../src/import';
import type { ImportResult, Statement, Warning } from '../src/model';
import {
  classifyResult,
  formatOrderTime,
  formatPeriod,
  isEstimateResult,
  summarizeBatch,
  summarizeEstimates,
} from '../src/summary';
import {
  buildBcaStatementPdf,
  buildForeignBankPdf,
  buildGojekOrderHistoryPdf,
  buildImageOnlyPdf,
  buildTahapanStatementPdf,
} from './support/pdf-fixture.mjs';

describe('formatPeriod', () => {
  it('menampilkan satu bulan dalam bahasa Indonesia', () => {
    expect(formatPeriod({ months: ['2026-11'], raw: 'NOVEMBER 2026' })).toBe('November 2026');
    expect(formatPeriod({ months: ['2026-01'], raw: '01/01/2026 - 31/01/2026' })).toBe(
      'Januari 2026',
    );
  });

  it('menampilkan rentang bulan berurutan dan daftar bulan yang tidak berurutan', () => {
    expect(formatPeriod({ months: ['2026-12', '2027-01'] })).toBe('Desember 2026 – Januari 2027');
    expect(formatPeriod({ months: ['2026-03', '2026-04', '2026-05'] })).toBe(
      'Maret 2026 – Mei 2026',
    );
    expect(formatPeriod({ months: ['2026-11', '2027-01'] })).toBe('November 2026, Januari 2027');
  });

  it('menandai periode yang tidak tersedia tanpa mengarang bulan', () => {
    expect(formatPeriod()).toBe('Tidak tersedia');
    expect(formatPeriod({ months: [] })).toBe('Tidak tersedia');
  });
});

describe('formatOrderTime', () => {
  it('memformat waktu lokal pesanan menjadi dd/mm/yyyy · h:mm AM/PM tanpa konversi zona waktu', () => {
    expect(formatOrderTime('2026-12-21', '07:42')).toBe('21/12/2026 · 7:42 AM');
    expect(formatOrderTime('2026-12-21', '12:15')).toBe('21/12/2026 · 12:15 PM');
    expect(formatOrderTime('2026-12-20', '20:05')).toBe('20/12/2026 · 8:05 PM');
    expect(formatOrderTime('2026-12-05', '00:05')).toBe('05/12/2026 · 12:05 AM');
    expect(formatOrderTime('2026-12-06', '12:10')).toBe('06/12/2026 · 12:10 PM');
    expect(formatOrderTime('2026-12-05', '00:00')).toBe('05/12/2026 · 12:00 AM');
    expect(formatOrderTime('2026-12-21')).toBe('21/12/2026');
    expect(formatOrderTime('2026-12-21', '7:42 AM')).toBe('21/12/2026 · 7:42 AM');
    expect(formatOrderTime('2026-12-21', 'tidak-valid')).toBe('21/12/2026');
  });

  it('menampilkan akhiran zona WIB/WITA/WIT hanya bila jam mencantumkannya', () => {
    for (const zone of ['WIB', 'WITA', 'WIT'] as const) {
      expect(formatOrderTime('2026-12-21', `07:42 ${zone}`)).toBe(`21/12/2026 · 7:42 AM ${zone}`);
      expect(formatOrderTime('2026-12-20', `20:05 ${zone.toLowerCase()}`)).toBe(
        `20/12/2026 · 8:05 PM ${zone}`,
      );
    }
    expect(formatOrderTime('2026-12-21', '07:42')).toBe('21/12/2026 · 7:42 AM');
  });
});

function pdfFile(bytes: Uint8Array, name: string): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], name, { type: 'application/pdf' });
}

function syntheticResult(
  status: ImportResult['status'],
  warnings: Warning[] = [],
  statements: Statement[] = [],
  fileName = 'sintetis.pdf',
): ImportResult {
  return { fileName, status, statements, warnings, pageCount: 1 };
}

const IDR_STATEMENT: Statement = {
  provider: 'BCA',
  variant: 'rekening-tahapan',
  currency: 'IDR',
  openingBalance: { minor: 100000000, currency: 'IDR' },
  closingBalance: { minor: 150000000, currency: 'IDR' },
  rows: [
    {
      date: '2026-11-02',
      description: 'SETORAN TUNAI',
      kind: 'credit',
      amount: { minor: 75000000, currency: 'IDR' },
      balance: { minor: 175000000, currency: 'IDR' },
      pages: [1],
    },
    {
      date: '2026-11-03',
      description: 'BIAYA ADMINISTRASI',
      kind: 'debit',
      amount: { minor: -25000000, currency: 'IDR' },
      balance: { minor: 150000000, currency: 'IDR' },
      pages: [1],
    },
  ],
  warnings: [],
};

describe('classifyResult', () => {
  it('memisahkan terverifikasi, selisih, belum terverifikasi, dan ditolak', () => {
    expect(classifyResult(syntheticResult('ok', [], [IDR_STATEMENT]))).toBe('verified');

    for (const code of ['balance-mismatch', 'total-mismatch', 'count-mismatch'] as const) {
      expect(
        classifyResult(
          syntheticResult(
            'warning',
            [{ code, message: 'selisih sintetis', severity: 'warning' }],
            [IDR_STATEMENT],
          ),
        ),
      ).toBe('mismatch');
    }

    expect(
      classifyResult(
        syntheticResult(
          'warning',
          [{ code: 'balance-unverified', message: 'belum', severity: 'warning' }],
          [IDR_STATEMENT],
        ),
      ),
    ).toBe('unverified');
    expect(classifyResult(syntheticResult('warning', [], [IDR_STATEMENT]))).toBe('unverified');

    for (const status of ['locked', 'scan', 'invalid', 'unknown'] as const) {
      expect(classifyResult(syntheticResult(status))).toBe('rejected');
    }
    expect(
      classifyResult(
        syntheticResult('warning', [
          { code: 'ambiguous-variant', message: 'varian ambigu', severity: 'warning' },
        ]),
      ),
    ).toBe('rejected');
  });
});

describe('summarizeBatch', () => {
  it('menjumlahkan hanya berkas terverifikasi dan mengosongkan bucket status lain', () => {
    const summary = summarizeBatch([
      syntheticResult('ok', [], [IDR_STATEMENT], 'terverifikasi-a.pdf'),
      syntheticResult('ok', [], [IDR_STATEMENT], 'terverifikasi-b.pdf'),
    ]);
    expect(summary.verified).toEqual({
      files: 2,
      fileNames: ['terverifikasi-a.pdf', 'terverifikasi-b.pdf'],
      transactions: 4,
      currencies: [
        {
          currency: 'IDR',
          transactions: 4,
          creditMinor: 150000000n,
          debitMinor: 50000000n,
        },
      ],
    });
    expect(summary.mismatch).toEqual({ files: 0, fileNames: [], transactions: 0, currencies: [] });
    expect(summary.unverified).toEqual({
      files: 0,
      fileNames: [],
      transactions: 0,
      currencies: [],
    });
    expect(summary.rejected).toEqual({ files: 0, fileNames: [], transactions: 0, currencies: [] });
  });

  it('mengelompokkan nominal per mata uang tanpa menjumlahkan lintas mata uang', () => {
    const usd: Statement = {
      ...IDR_STATEMENT,
      currency: 'USD',
      rows: [
        {
          date: '2026-11-02',
          description: 'ONLINE PURCHASE',
          kind: 'debit',
          amount: { minor: -1234, currency: 'USD' },
          pages: [1],
        },
        {
          date: '2026-11-03',
          description: 'REFUND',
          kind: 'credit',
          amount: { minor: 500, currency: 'USD' },
          pages: [1],
        },
      ],
    };
    const summary = summarizeBatch([
      syntheticResult('ok', [], [IDR_STATEMENT]),
      syntheticResult(
        'warning',
        [{ code: 'balance-unverified', message: 'belum dapat diverifikasi', severity: 'warning' }],
        [usd],
      ),
    ]);

    expect(summary.verified.currencies).toEqual([
      { currency: 'IDR', transactions: 2, creditMinor: 75000000n, debitMinor: 25000000n },
    ]);
    expect(summary.unverified.currencies).toEqual([
      { currency: 'USD', transactions: 2, creditMinor: 500n, debitMinor: 1234n },
    ]);
  });

  it('menjumlahkan nominal di atas MAX_SAFE_INTEGER secara eksak tanpa RangeError', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const large: Statement = {
      ...IDR_STATEMENT,
      rows: [
        {
          date: '2026-11-02',
          description: 'KREDIT BESAR SINTETIS',
          kind: 'credit',
          amount: { minor: max, currency: 'IDR' },
          pages: [1],
        },
        {
          date: '2026-11-03',
          description: 'DEBIT BESAR SINTETIS',
          kind: 'debit',
          amount: { minor: -max, currency: 'IDR' },
          pages: [1],
        },
      ],
    };

    const summary = summarizeBatch([
      syntheticResult('ok', [], [large], 'besar-a.pdf'),
      syntheticResult('ok', [], [large], 'besar-b.pdf'),
    ]);

    expect(summary.verified.transactions).toBe(4);
    expect(summary.verified.currencies).toEqual([
      {
        currency: 'IDR',
        transactions: 4,
        creditMinor: 18014398509481982n,
        debitMinor: 18014398509481982n,
      },
    ]);
  });

  it('mengumpulkan rincian selisih dari peringatan validasi dengan nilai diharapkan dan tercatat', () => {
    const mismatchWarning: Warning = {
      code: 'balance-mismatch',
      message:
        'Saldo awal ditambah seluruh mutasi menghasilkan Rp1.500.000,00, sedangkan saldo akhir tercatat Rp1.600.000,00.',
      severity: 'warning',
      expected: { minor: 150000000, currency: 'IDR' },
      actual: { minor: 160000000, currency: 'IDR' },
      difference: { minor: 10000000, currency: 'IDR' },
    };
    const summary = summarizeBatch([
      syntheticResult('warning', [mismatchWarning], [IDR_STATEMENT], 'selisih.pdf'),
    ]);

    expect(summary.verified.files).toBe(0);
    expect(summary.verified.transactions).toBe(0);
    expect(summary.mismatch).toMatchObject({ files: 1, transactions: 2 });
    expect(summary.discrepancies).toEqual([
      {
        fileName: 'selisih.pdf',
        code: 'balance-mismatch',
        expected: { minor: 150000000, currency: 'IDR' },
        actual: { minor: 160000000, currency: 'IDR' },
        difference: { minor: 10000000, currency: 'IDR' },
        message: mismatchWarning.message,
      },
    ]);
  });

  it('tidak menggolongkan berkas dengan konflik periode sebagai terverifikasi atau menambahkannya ke total terverifikasi', async () => {
    const conflict = pdfFile(
      buildTahapanStatementPdf({ periodPage2: 'NOVEMBER 2027' }),
      'konflik-periode-sintetis.pdf',
    );
    const valid = pdfFile(buildBcaStatementPdf(), 'laporan-valid-sintetis.pdf');

    const results = await readBatch([conflict, valid]);
    const summary = summarizeBatch(results);

    expect(classifyResult(results[0]!)).not.toBe('verified');
    expect(summary.verified).toEqual({
      files: 1,
      fileNames: ['laporan-valid-sintetis.pdf'],
      transactions: 5,
      currencies: [
        {
          currency: 'IDR',
          transactions: 5,
          creditMinor: 75000000n,
          debitMinor: 42550000n,
        },
      ],
    });
    expect([...summary.mismatch.fileNames, ...summary.unverified.fileNames]).toContain(
      'konflik-periode-sintetis.pdf',
    );
  });

  it('membaca batch PDF sintetis campuran lalu memisahkan total per status dan mata uang', async () => {
    const files = [
      pdfFile(buildBcaStatementPdf(), 'laporan-valid-sintetis.pdf'),
      pdfFile(buildTahapanStatementPdf({ currency: 'USD' }), 'tahapan-usd-sintetis.pdf'),
      pdfFile(
        buildBcaStatementPdf({ closingBalance: '9,999,999.00' }),
        'selisih-saldo-sintetis.pdf',
      ),
      pdfFile(buildBcaStatementPdf({ omitBalances: true }), 'tanpa-saldo-sintetis.pdf'),
      pdfFile(buildTahapanStatementPdf({ ambiguousVariant: true }), 'varian-ambigu-sintetis.pdf'),
      pdfFile(buildImageOnlyPdf(), 'pindai-sintetis.pdf'),
      pdfFile(
        buildBcaStatementPdf({ encrypt: { userPassword: 'sandi-sintetis' } }),
        'terkunci-sintetis.pdf',
      ),
      pdfFile(buildForeignBankPdf(), 'bank-asing-sintetis.pdf'),
      pdfFile(new TextEncoder().encode('bukan PDF, data sintetis'), 'rusak-sintetis.pdf'),
    ];

    const results = await readBatch(files);
    const summary = summarizeBatch(results);

    expect(summary.files).toBe(9);
    expect(summary.pages).toBe(12);
    expect(summary.verified).toEqual({
      files: 2,
      fileNames: ['laporan-valid-sintetis.pdf', 'tahapan-usd-sintetis.pdf'],
      transactions: 11,
      currencies: [
        {
          currency: 'IDR',
          transactions: 5,
          creditMinor: 75000000n,
          debitMinor: 42550000n,
        },
        {
          currency: 'USD',
          transactions: 6,
          creditMinor: 60000000n,
          debitMinor: 35050000n,
        },
      ],
    });
    expect(summary.mismatch).toEqual({
      files: 1,
      fileNames: ['selisih-saldo-sintetis.pdf'],
      transactions: 5,
      currencies: [
        {
          currency: 'IDR',
          transactions: 5,
          creditMinor: 75000000n,
          debitMinor: 42550000n,
        },
      ],
    });
    expect(summary.unverified).toEqual({
      files: 1,
      fileNames: ['tanpa-saldo-sintetis.pdf'],
      transactions: 3,
      currencies: [
        {
          currency: 'IDR',
          transactions: 3,
          creditMinor: 75000000n,
          debitMinor: 25000000n,
        },
      ],
    });
    expect(summary.rejected).toEqual({
      files: 5,
      fileNames: [
        'varian-ambigu-sintetis.pdf',
        'pindai-sintetis.pdf',
        'terkunci-sintetis.pdf',
        'bank-asing-sintetis.pdf',
        'rusak-sintetis.pdf',
      ],
      transactions: 0,
      currencies: [],
    });
    expect(summary.discrepancies).toHaveLength(1);
    expect(summary.discrepancies[0]).toMatchObject({
      fileName: 'selisih-saldo-sintetis.pdf',
      code: 'balance-mismatch',
      expected: { minor: 132450000, currency: 'IDR' },
      actual: { minor: 999999900, currency: 'IDR' },
      difference: { minor: 867549900, currency: 'IDR' },
    });
    expect(summary.verified.currencies.map((total) => total.currency)).toEqual(['IDR', 'USD']);
  });
});

describe('perkiraan pesanan Gojek pada ringkasan', () => {
  it('tidak pernah memasukkan berkas perkiraan ke bucket terverifikasi atau hitungan berkas mutasi', async () => {
    const results = await readBatch([
      pdfFile(buildBcaStatementPdf(), 'laporan-valid-sintetis.pdf'),
      pdfFile(buildGojekOrderHistoryPdf(), 'riwayat-pesanan-gojek-sintetis.pdf'),
    ]);
    const summary = summarizeBatch(results);
    const [bca, gojek] = results;

    expect(gojek ? isEstimateResult(gojek) : false).toBe(true);
    expect(bca ? isEstimateResult(bca) : true).toBe(false);
    expect(gojek ? classifyResult(gojek) : 'verified').not.toBe('verified');
    expect(summary.files).toBe(1);
    expect(summary.pages).toBe(2);
    expect(summary.verified).toEqual({
      files: 1,
      fileNames: ['laporan-valid-sintetis.pdf'],
      transactions: 5,
      currencies: [
        {
          currency: 'IDR',
          transactions: 5,
          creditMinor: 75000000n,
          debitMinor: 42550000n,
        },
      ],
    });
    expect(summary.mismatch.files).toBe(0);
    expect(summary.unverified.files).toBe(0);
    expect(summary.rejected.files).toBe(0);
    expect(summary.estimates).toEqual({
      reports: 1,
      orders: 5,
      fileNames: ['riwayat-pesanan-gojek-sintetis.pdf'],
      currencies: [{ currency: 'IDR', orders: 5, totalMinor: 19450000n }],
    });
    expect(summarizeEstimates(results)).toEqual(summary.estimates);
  });

  it('menjumlahkan perkiraan per mata uang tanpa menjumlahkan lintas mata uang', async () => {
    const results = await readBatch([
      pdfFile(buildGojekOrderHistoryPdf(), 'gojek-idr.pdf'),
      pdfFile(buildGojekOrderHistoryPdf({ currency: 'USD' }), 'gojek-usd.pdf'),
    ]);
    const summary = summarizeBatch(results);

    expect(summary.files).toBe(0);
    expect(summary.verified.files).toBe(0);
    expect(summary.verified.transactions).toBe(0);
    expect(summary.verified.currencies).toEqual([]);
    expect(summary.estimates).toEqual({
      reports: 2,
      orders: 10,
      fileNames: ['gojek-idr.pdf', 'gojek-usd.pdf'],
      currencies: [
        { currency: 'IDR', orders: 5, totalMinor: 19450000n },
        { currency: 'USD', orders: 5, totalMinor: 19450000n },
      ],
    });
  });

  it('tetap menghitung berkas perkiraan bermasalah di estimates, bukan sebagai selisih mutasi', async () => {
    const results = await readBatch([
      pdfFile(buildGojekOrderHistoryPdf({ mismatchTotal: '999,000.00' }), 'gojek-selisih.pdf'),
    ]);
    const summary = summarizeBatch(results);

    expect(results[0]?.status).toBe('warning');
    expect(summary.files).toBe(0);
    expect(summary.mismatch.files).toBe(0);
    expect(summary.unverified.files).toBe(0);
    expect(summary.rejected.files).toBe(0);
    expect(summary.discrepancies).toEqual([]);
    expect(summary.estimates.orders).toBe(5);
    expect(summary.estimates.reports).toBe(1);
    expect(summary.estimates.currencies).toEqual([
      { currency: 'IDR', orders: 5, totalMinor: 19450000n },
    ]);
  });
});
