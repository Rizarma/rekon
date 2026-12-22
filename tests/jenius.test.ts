import { describe, expect, it } from 'vitest';

import {
  detectJeniusOldVariant,
  isJeniusOldStatement,
  jeniusOldAdapter,
  parseOld,
} from '../src/adapters/jenius-old';
import {
  detectJeniusNewVariant,
  isJeniusNewStatement,
  jeniusNewAdapter,
  parseNew,
} from '../src/adapters/jenius-new';
import { selectAdapter } from '../src/adapters/registry';
import { readBatch } from '../src/import';
import type { Money, Page, Statement } from '../src/model';
import { extractPdfPages } from '../src/pdf';
import { validate } from '../src/validate';
import {
  buildBcaStatementPdf,
  buildJeniusStatementPdf,
  buildSeaBankStatementPdf,
} from './support/pdf-fixture.mjs';
import { makePage, run, type RunSpec } from './support/pages';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function pdfFile(bytes: Uint8Array, name: string): File {
  return new File([toArrayBuffer(bytes)], name, { type: 'application/pdf' });
}

async function pagesOf(bytes: Uint8Array): Promise<Page[]> {
  return extractPdfPages(toArrayBuffer(bytes));
}

interface BlockTotals {
  account: string | undefined;
  currency: string;
  rows: number;
  opening: number | undefined;
  closing: number | undefined;
  debit: number;
  credit: number;
}

function blockTotals(statements: Statement[]): BlockTotals[] {
  return statements.map((statement) => ({
    account: statement.account,
    currency: statement.currency,
    rows: statement.rows.length,
    opening: statement.openingBalance?.minor,
    closing: statement.closingBalance?.minor,
    debit: statement.rows
      .filter((row) => row.kind === 'debit')
      .reduce((total, row) => total + Math.abs(row.amount.minor), 0),
    credit: statement.rows
      .filter((row) => row.kind === 'credit')
      .reduce((total, row) => total + row.amount.minor, 0),
  }));
}

function moneyList(statements: Statement[]): Money[] {
  return statements.flatMap((statement) => statement.rows.map((row) => row.amount));
}

async function readJenius(format: 'lama' | 'baru', name = `jenius-${format}.pdf`) {
  const [result] = await readBatch([pdfFile(buildJeniusStatementPdf({ format }), name)]);
  return result;
}

describe('Adapter Jenius Rekening', () => {
  it('membaca dua varian dari isi walau nama berkas ditukar dan total keduanya setara', async () => {
    const oldBytes = buildJeniusStatementPdf({ format: 'lama' });
    const newBytes = buildJeniusStatementPdf({ format: 'baru' });

    const results = await readBatch([
      pdfFile(oldBytes, 'laporan-format-baru-sintetis.pdf'),
      pdfFile(newBytes, 'laporan-format-lama-sintetis.pdf'),
    ]);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok']);
    expect(results.map((result) => result.warnings)).toEqual([[], []]);
    expect(results.map((result) => result.pageCount)).toEqual([4, 4]);

    const oldStatements = results[0]?.statements ?? [];
    const newStatements = results[1]?.statements ?? [];
    expect(oldStatements).toHaveLength(4);
    expect(newStatements).toHaveLength(4);
    expect(oldStatements.every((statement) => statement.provider === 'Jenius')).toBe(true);
    expect(newStatements.every((statement) => statement.provider === 'Jenius')).toBe(true);
    expect(oldStatements.map((statement) => statement.variant)).toEqual(
      Array(4).fill('format-lama'),
    );
    expect(newStatements.map((statement) => statement.variant)).toEqual(
      Array(4).fill('format-baru'),
    );

    const keys = (statements: Statement[]) =>
      statements.map((statement) => [statement.account, statement.currency]);
    const expectedKeys = [
      ['Rekening Utama', 'IDR'],
      ['Saver', 'IDR'],
      ['e-Card', 'IDR'],
      ['Rekening Utama', 'USD'],
    ];
    expect(keys(oldStatements)).toEqual(expectedKeys);
    expect(keys(newStatements)).toEqual(expectedKeys);

    for (const statement of [...oldStatements, ...newStatements]) {
      expect(statement.period).toEqual({
        months: ['2026-11'],
        raw: '01/11/2026 - 30/11/2026',
      });
      expect(validate(statement)).toEqual([]);
    }

    expect(blockTotals(oldStatements)).toEqual(blockTotals(newStatements));
    expect(blockTotals(oldStatements)).toEqual([
      {
        account: 'Rekening Utama',
        currency: 'IDR',
        rows: 5,
        opening: 1_250_000_000,
        closing: 984_000_000,
        debit: 366_000_000,
        credit: 100_000_000,
      },
      {
        account: 'Saver',
        currency: 'IDR',
        rows: 2,
        opening: 400_000_000,
        closing: 425_000_000,
        debit: 10_000_000,
        credit: 35_000_000,
      },
      {
        account: 'e-Card',
        currency: 'IDR',
        rows: 3,
        opening: 75_000_000,
        closing: 71_250_000,
        debit: 7_500_000,
        credit: 3_750_000,
      },
      {
        account: 'Rekening Utama',
        currency: 'USD',
        rows: 3,
        opening: 10_000,
        closing: 8_500,
        debit: 4_500,
        credit: 3_000,
      },
    ]);

    const currencies = [...new Set(newStatements.flatMap((statement) => statement.currency))];
    expect(currencies).toEqual(['IDR', 'USD']);
    expect(oldStatements.every((statement) => statement.rows.length > 0)).toBe(true);
  });

  it('memisahkan subrekening dan mata uang menjadi Statement sendiri tanpa mencampur baris', async () => {
    const result = await readJenius('baru');
    const statements = result?.statements ?? [];
    expect(statements).toHaveLength(4);

    for (const statement of statements) {
      expect(statement.rows.length).toBeGreaterThan(0);
      expect(statement.rows.every((row) => row.amount.currency === statement.currency)).toBe(true);
      expect(
        statement.rows.every((row) => !row.balance || row.balance.currency === statement.currency),
      ).toBe(true);
      if (statement.openingBalance) {
        expect(statement.openingBalance.currency).toBe(statement.currency);
      }
      if (statement.closingBalance) {
        expect(statement.closingBalance.currency).toBe(statement.currency);
      }
    }

    const [utama, saver, eCard, utamaUsd] = statements;
    expect(
      utama?.rows.map((row) => [row.date, row.kind, row.amount.minor, row.description]),
    ).toEqual([
      ['2026-11-02', 'debit', -25_000_000, 'TRANSFER KE REKENING LAIN A/N NASABAH CONTOH'],
      ['2026-11-03', 'debit', -12_500_000, 'PEMBAYARAN BELANJA ONLINE TOKO SINTETIS CONTOH'],
      ['2026-11-05', 'credit', 100_000_000, 'TERIMA TRANSFER DARI REKENING LAIN'],
      ['2026-11-07', 'debit', -200_000_000, 'TRANSFER KE SAVER SINTETIS LANJUTAN LINTAS HALAMAN'],
      ['2026-11-20', 'debit', -128_500_000, 'PEMBAYARAN TAGIHAN KARTU'],
    ]);
    expect(utama?.rows.map((row) => row.balance?.minor)).toEqual([
      1_225_000_000, 1_212_500_000, 1_312_500_000, 1_112_500_000, 984_000_000,
    ]);

    expect(saver?.account).toBe('Saver');
    expect(saver?.rows.map((row) => row.description)).toEqual([
      'SETORAN DARI REKENING UTAMA',
      'PENARIKAN KE REKENING UTAMA',
    ]);
    expect(eCard?.account).toBe('e-Card');
    expect(eCard?.rows.map((row) => [row.date, row.kind, row.amount.minor])).toEqual([
      ['2026-11-04', 'debit', -5_000_000],
      ['2026-11-09', 'debit', -2_500_000],
      ['2026-11-12', 'credit', 3_750_000],
    ]);

    expect(utamaUsd?.account).toBe('Rekening Utama');
    expect(utamaUsd?.currency).toBe('USD');
    expect(utamaUsd?.rows.map((row) => row.description)).toEqual([
      'PEMBELIAN LUAR NEGERI',
      'TERIMA TRANSFER USD',
      'BIAYA LAYANAN USD',
    ]);
    expect(utamaUsd?.rows.map((row) => row.amount)).toEqual([
      { minor: -2_500, currency: 'USD' },
      { minor: 3_000, currency: 'USD' },
      { minor: -2_000, currency: 'USD' },
    ]);
    expect(utamaUsd?.rows.map((row) => row.balance)).toEqual([
      { minor: 7_500, currency: 'USD' },
      { minor: 10_500, currency: 'USD' },
      { minor: 8_500, currency: 'USD' },
    ]);
  });

  it('mengabaikan ringkasan portofolio dan saldo kartu tertaut sebagai mutasi atau blok', async () => {
    for (const format of ['lama', 'baru'] as const) {
      const result = await readJenius(format);
      const statements = result?.statements ?? [];
      const rows = statements.flatMap((statement) => statement.rows);
      expect(rows).toHaveLength(13);
      expect(statements.map((statement) => statement.account)).toEqual([
        'Rekening Utama',
        'Saver',
        'e-Card',
        'Rekening Utama',
      ]);
      for (const row of rows) {
        expect(row.description).not.toMatch(/PORTOFOLIO|TERTAUT|KARTU KREDIT/i);
      }
      for (const statement of statements) {
        expect(statement.account).not.toMatch(/Portofolio|Tertaut|Kartu Kredit/i);
        expect(statement.rows.every((row) => row.description !== 'Kartu Kredit Tertaut')).toBe(
          true,
        );
      }
      const amounts = moneyList(statements);
      expect(amounts.some((amount) => Math.abs(amount.minor) === 350_000_000)).toBe(false);
      expect(amounts.some((amount) => Math.abs(amount.minor) === 1_480_250_000)).toBe(false);
      expect(statements).toHaveLength(4);
    }
  });

  it('menggabungkan header blok berulang dan baris lanjutan lintas halaman', async () => {
    for (const format of ['lama', 'baru'] as const) {
      const result = await readJenius(format);
      const statements = result?.statements ?? [];
      expect(statements).toHaveLength(4);

      const utama = statements[0];
      expect(utama?.rows[0]).toMatchObject({
        description: 'TRANSFER KE REKENING LAIN A/N NASABAH CONTOH',
        pages: [1],
      });
      expect(utama?.rows[1]).toMatchObject({
        description: 'PEMBAYARAN BELANJA ONLINE TOKO SINTETIS CONTOH',
        pages: [1],
      });
      expect(utama?.rows[3]).toMatchObject({
        date: '2026-11-07',
        kind: 'debit',
        description: 'TRANSFER KE SAVER SINTETIS LANJUTAN LINTAS HALAMAN',
        amount: { minor: -200_000_000, currency: 'IDR' },
        balance: { minor: 1_112_500_000, currency: 'IDR' },
        pages: [1, 2],
      });
      expect(utama?.rows.map((row) => row.pages)).toEqual([[1], [1], [1], [1, 2], [2]]);

      const saver = statements[1];
      expect(saver?.rows.map((row) => row.pages)).toEqual([[2], [2]]);
      const eCard = statements[2];
      expect(eCard?.rows.map((row) => row.pages)).toEqual([[2], [2], [3]]);
      const utamaUsd = statements[3];
      expect(utamaUsd?.rows.map((row) => row.pages)).toEqual([[3], [3], [4]]);
    }
  });

  it('memvalidasi saldo per blok (subrekening × mata uang) dan hanya menandai blok yang selisih', async () => {
    const [saverMismatch] = await readBatch([
      pdfFile(
        buildJeniusStatementPdf({
          format: 'baru',
          mismatch: { account: 'Saver', currency: 'IDR', closing: '4,999,000.00' },
        }),
        'jenius-saver-selisih.pdf',
      ),
    ]);

    expect(saverMismatch?.status).toBe('warning');
    expect(saverMismatch?.statements).toHaveLength(4);
    expect(saverMismatch?.warnings).toHaveLength(1);
    expect(saverMismatch?.warnings[0]).toMatchObject({
      code: 'balance-mismatch',
      expected: { minor: 425_000_000, currency: 'IDR' },
      actual: { minor: 499_900_000, currency: 'IDR' },
      difference: { minor: 74_900_000, currency: 'IDR' },
    });
    expect(saverMismatch?.warnings[0]?.message).toContain('Rp4.250.000,00');
    expect(saverMismatch?.warnings[0]?.message).toContain('Rp4.999.000,00');
    const saverStatements = saverMismatch?.statements ?? [];
    expect(saverStatements.map((statement) => validate(statement).length)).toEqual([0, 1, 0, 0]);
    expect(
      validate(saverStatements[1] ?? saverStatements[0]!).map((warning) => warning.code),
    ).toEqual(['balance-mismatch']);

    const [usdMismatch] = await readBatch([
      pdfFile(
        buildJeniusStatementPdf({
          format: 'lama',
          mismatch: { account: 'Rekening Utama', currency: 'USD', closing: '90.00' },
        }),
        'jenius-usd-selisih.pdf',
      ),
    ]);

    expect(usdMismatch?.status).toBe('warning');
    expect(usdMismatch?.warnings).toHaveLength(1);
    expect(usdMismatch?.warnings[0]).toMatchObject({
      code: 'balance-mismatch',
      expected: { minor: 8_500, currency: 'USD' },
      actual: { minor: 9_000, currency: 'USD' },
      difference: { minor: 500, currency: 'USD' },
    });
    expect(usdMismatch?.warnings[0]?.message).toContain('USD 85,00');
    expect(usdMismatch?.warnings[0]?.message).toContain('USD 90,00');
    const usdStatements = usdMismatch?.statements ?? [];
    expect(usdStatements.map((statement) => validate(statement).length)).toEqual([0, 0, 0, 1]);
    const usdBlock = usdStatements[3];
    const usdValidation = usdBlock ? validate(usdBlock) : [];
    expect(usdValidation[0]).toMatchObject({
      code: 'balance-mismatch',
      expected: { minor: 8_500, currency: 'USD' },
      actual: { minor: 9_000, currency: 'USD' },
    });
    expect(usdBlock?.warnings).toEqual([]);
  });

  it('menolak dokumen yang memuat penanda kedua format sebagai varian ambigu tanpa menebak', async () => {
    const newAmbiguous = await readBatch([
      pdfFile(buildJeniusStatementPdf({ format: 'baru', ambiguous: true }), 'jenius-campur.pdf'),
    ]);
    const oldAmbiguous = await readBatch([
      pdfFile(
        buildJeniusStatementPdf({ format: 'lama', ambiguous: true }),
        'jenius-campur-lama.pdf',
      ),
    ]);
    for (const [result] of [newAmbiguous, oldAmbiguous]) {
      expect(result?.status).toBe('warning');
      expect(result?.statements).toEqual([]);
      expect(result?.pageCount).toBe(4);
      expect(result?.warnings).toHaveLength(1);
      expect(result?.warnings[0]?.code).toBe('ambiguous-variant');
      expect(result?.warnings[0]?.message).toMatch(/report variant for Jenius/);
      expect(result?.warnings[0]?.message).toMatch(/could not be confirmed/);
      expect(result?.warnings[0]?.message).toMatch(/format-lama/);
      expect(result?.warnings[0]?.message).toMatch(/format-baru/);
      expect(result?.warnings[0]?.message).not.toMatch(/\d{2,}/);
    }

    const ambiguousPages = await pagesOf(buildJeniusStatementPdf({ ambiguous: true }));
    expect(isJeniusOldStatement(ambiguousPages)).toBe(true);
    expect(isJeniusNewStatement(ambiguousPages)).toBe(true);
    expect(detectJeniusOldVariant(ambiguousPages)).toEqual({
      status: 'ambiguous',
      variants: ['format-lama', 'format-baru'],
    });
    expect(detectJeniusNewVariant(ambiguousPages)).toEqual({
      status: 'ambiguous',
      variants: ['format-lama', 'format-baru'],
    });
    expect(selectAdapter([jeniusOldAdapter, jeniusNewAdapter], ambiguousPages)).toEqual({
      status: 'ambiguous',
      labels: ['Jenius'],
      variants: ['format-lama', 'format-baru'],
    });

    const [ambiguous, valid] = await readBatch([
      pdfFile(buildJeniusStatementPdf({ format: 'baru', ambiguous: true }), 'ambigu.pdf'),
      pdfFile(buildBcaStatementPdf(), 'valid-setelah-ambigu.pdf'),
    ]);
    expect(ambiguous?.warnings[0]?.code).toBe('ambiguous-variant');
    expect(valid?.status).toBe('ok');
    expect(valid?.statements[0]?.rows).toHaveLength(5);
  });

  it('mendeteksi varian dan memilih adapter dari isi, bukan nama berkas atau penyedia lain', async () => {
    const oldPages = await pagesOf(buildJeniusStatementPdf({ format: 'lama' }));
    const newPages = await pagesOf(buildJeniusStatementPdf({ format: 'baru' }));
    const bcaPages = await pagesOf(buildBcaStatementPdf());
    const seaBankPages = await pagesOf(buildSeaBankStatementPdf());

    expect(isJeniusOldStatement(oldPages)).toBe(true);
    expect(isJeniusNewStatement(oldPages)).toBe(false);
    expect(isJeniusOldStatement(newPages)).toBe(false);
    expect(isJeniusNewStatement(newPages)).toBe(true);
    expect(isJeniusOldStatement(bcaPages)).toBe(false);
    expect(isJeniusNewStatement(seaBankPages)).toBe(false);
    expect(selectAdapter([jeniusOldAdapter, jeniusNewAdapter], oldPages)).toMatchObject({
      status: 'matched',
      variant: 'format-lama',
    });
    expect(selectAdapter([jeniusOldAdapter, jeniusNewAdapter], newPages)).toMatchObject({
      status: 'matched',
      variant: 'format-baru',
    });

    expect(parseOld(oldPages)).toHaveLength(4);
    expect(parseOld(oldPages).every((statement) => statement.variant === 'format-lama')).toBe(true);
    expect(parseOld(newPages)).toEqual([]);
    expect(parseNew(newPages)).toHaveLength(4);
    expect(parseNew(newPages).every((statement) => statement.variant === 'format-baru')).toBe(true);
    expect(parseNew(oldPages)).toEqual([]);
    expect(parseOld(bcaPages)).toEqual([]);
    expect(parseNew(seaBankPages)).toEqual([]);

    const results = await readBatch([
      pdfFile(buildJeniusStatementPdf({ format: 'lama' }), 'seabank-januari-2026.pdf'),
      pdfFile(buildJeniusStatementPdf({ format: 'baru' }), 'laporan-bca-januari-2026.pdf'),
      pdfFile(buildBcaStatementPdf(), 'jenius-format-lama-2026.pdf'),
      pdfFile(buildSeaBankStatementPdf(), 'jenius-format-baru-2026.pdf'),
    ]);
    expect(results.map((result) => result.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(results.map((result) => result.statements[0]?.provider)).toEqual([
      'Jenius',
      'Jenius',
      'BCA',
      'SeaBank',
    ]);
    expect(results.map((result) => result.statements[0]?.variant)).toEqual([
      'format-lama',
      'format-baru',
      'rekening-tahapan',
      'rekening-tabungan',
    ]);
  });

  it('mendukung kode mata uang lain (SGD) sebagai blok terpisah tanpa mencampur mata uang', async () => {
    for (const format of ['lama', 'baru'] as const) {
      const [result] = await readBatch([
        pdfFile(buildJeniusStatementPdf({ format, includeSgd: true }), `jenius-sgd-${format}.pdf`),
      ]);

      expect(result?.status).toBe('ok');
      expect(result?.warnings).toEqual([]);
      const statements = result?.statements ?? [];
      expect(statements).toHaveLength(5);
      expect(statements.map((statement) => [statement.account, statement.currency])).toEqual([
        ['Rekening Utama', 'IDR'],
        ['Saver', 'IDR'],
        ['e-Card', 'IDR'],
        ['Rekening Utama', 'USD'],
        ['Saver', 'SGD'],
      ]);
      expect([
        ...new Set(
          statements.flatMap((statement) => statement.rows.map((row) => row.amount.currency)),
        ),
      ]).toEqual(['IDR', 'USD', 'SGD']);
      const sgd = statements[4];
      expect(sgd?.rows).toHaveLength(1);
      expect(sgd?.openingBalance).toEqual({ minor: 50_000, currency: 'SGD' });
      expect(sgd?.closingBalance).toEqual({ minor: 55_000, currency: 'SGD' });
      expect(sgd?.rows[0]?.amount).toEqual({ minor: 5_000, currency: 'SGD' });
      expect(sgd?.rows[0]?.balance).toEqual({ minor: 55_000, currency: 'SGD' });
      expect(statements.every((statement) => validate(statement).length === 0)).toBe(true);
    }
  });

  it('mengabaikan baris "Kartu Kredit Tertaut · IDR" di dalam Ringkasan Portofolio tanpa membuka blok palsu', async () => {
    for (const format of ['lama', 'baru'] as const) {
      const [result] = await readBatch([
        pdfFile(
          buildJeniusStatementPdf({ format, summaryWithLinkedCard: true }),
          `jenius-ringkasan-tertaut-${format}.pdf`,
        ),
      ]);
      expect(result?.status).toBe('ok');
      expect(result?.warnings).toEqual([]);
      const statements = result?.statements ?? [];
      expect(statements).toHaveLength(4);
      expect(statements.map((statement) => [statement.account, statement.currency])).toEqual([
        ['Rekening Utama', 'IDR'],
        ['Saver', 'IDR'],
        ['e-Card', 'IDR'],
        ['Rekening Utama', 'USD'],
      ]);
      expect(statements.flatMap((statement) => statement.rows)).toHaveLength(13);
      for (const statement of statements) {
        expect(statement.account).not.toMatch(/Tertaut|Kartu Kredit|·/i);
        expect(statement.rows.some((row) => /Tertaut/i.test(row.description))).toBe(false);
        expect(validate(statement)).toEqual([]);
      }
    }
  });

  it('mengklasifikasikan angka panjang rata kanan berdasarkan tepi kanan, bukan titik tengah', () => {
    const rightAt = (text: string, rightEdge: number, width: number): RunSpec => ({
      text,
      x: rightEdge - width,
      width,
    });
    const oldPages = [
      makePage(1, [
        { y: 800, runs: [run('JENIUS', 40)] },
        { y: 788, runs: [run('LAPORAN REKENING', 40)] },
        { y: 772, runs: [run('Periode : 01/11/2026 - 30/11/2026', 40)] },
        { y: 752, runs: [run('Rekening Utama', 40)] },
        { y: 738, runs: [run('Mata Uang : IDR', 40)] },
        {
          y: 712,
          runs: [
            run('Tanggal', 40),
            run('Keterangan', 95),
            run('Debit', 292),
            run('Kredit', 392),
            run('Saldo', 492),
          ],
        },
        {
          y: 692,
          runs: [
            run('02/11/2026', 40),
            run('SETORAN PANJANG', 95),
            rightAt('1,000,000.00', 472, 180),
            rightAt('9,500,000.00', 585, 200),
          ],
        },
      ]),
    ];
    const oldStatements = parseOld(oldPages);
    expect(oldStatements).toHaveLength(1);
    expect(oldStatements[0]?.warnings).toEqual([]);
    expect(oldStatements[0]?.rows).toHaveLength(1);
    expect(oldStatements[0]?.rows[0]).toMatchObject({
      date: '2026-11-02',
      description: 'SETORAN PANJANG',
      kind: 'credit',
      amount: { minor: 100_000_000, currency: 'IDR' },
      balance: { minor: 950_000_000, currency: 'IDR' },
    });

    const newPages = [
      makePage(1, [
        { y: 800, runs: [run('JENIUS', 40)] },
        { y: 788, runs: [run('LAPORAN REKENING', 40)] },
        { y: 772, runs: [run('Periode : 01/11/2026 - 30/11/2026', 40)] },
        { y: 752, runs: [run('Rekening Utama · IDR', 40)] },
        {
          y: 726,
          runs: [run('Tanggal', 40), run('Keterangan', 95), run('Nominal', 392), run('Saldo', 492)],
        },
        {
          y: 706,
          runs: [
            run('03/11/2026', 40),
            run('PEMBAYARAN PANJANG', 95),
            rightAt('+1,000,000.00', 472, 190),
            rightAt('9,600,000.00', 585, 210),
          ],
        },
      ]),
    ];
    const newStatements = parseNew(newPages);
    expect(newStatements).toHaveLength(1);
    expect(newStatements[0]?.warnings).toEqual([]);
    expect(newStatements[0]?.rows).toHaveLength(1);
    expect(newStatements[0]?.rows[0]).toMatchObject({
      date: '2026-11-03',
      description: 'PEMBAYARAN PANJANG',
      kind: 'credit',
      amount: { minor: 100_000_000, currency: 'IDR' },
      balance: { minor: 960_000_000, currency: 'IDR' },
    });
  });

  it('mengembalikan daftar kosong untuk dokumen tanpa blok transaksi yang valid', async () => {
    const pages = await pagesOf(buildJeniusStatementPdf({ format: 'baru' }));
    const headerOnly = pages.map((page) => ({
      ...page,
      lines: page.lines.filter((line) => /^JENIUS|^LAPORAN REKENING/.test(line.text.trim())),
    }));
    expect(parseNew(headerOnly)).toEqual([]);
    expect(parseOld(headerOnly)).toEqual([]);
  });
});
