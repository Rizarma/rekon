import { describe, expect, it } from 'vitest';

import {
  buildBcaStatementPdf,
  buildGoPayStatementPdf,
  buildJeniusCreditCardPdf,
  buildJeniusStatementPdf,
  buildSeaBankStatementPdf,
} from './support/pdf-fixture.mjs';
import { goPayAdapter, isGoPayStatement, parseGoPay } from '../src/adapters/gopay';
import { selectAdapter } from '../src/adapters/registry';
import { readBatch } from '../src/import';
import type { Page, Row, Statement } from '../src/model';
import { extractPdfPages } from '../src/pdf';
import { validate } from '../src/validate';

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

async function readGoPay(options = {}, name = 'gopay-desember-sintetis.pdf') {
  const [result] = await readBatch([pdfFile(buildGoPayStatementPdf(options), name)]);
  return result;
}

function rowsOf(statement: Statement | undefined): Row[] {
  return statement?.rows ?? [];
}

describe('Adapter GoPay', () => {
  it('membaca dua blok dompet (GoPay Saldo & GoPay Tabungan) dengan tanggal, jam, metode, nominal, dan ringkasan', async () => {
    const result = await readGoPay({}, 'laporan-apa-saja.pdf');
    const statements = result?.statements ?? [];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(result?.pageCount).toBe(3);
    expect(statements).toHaveLength(2);

    const [saldo, tabungan] = statements;
    expect(saldo).toMatchObject({
      provider: 'GoPay',
      variant: 'dompet-digital',
      currency: 'IDR',
      account: 'GoPay Saldo',
    });
    expect(saldo?.period).toEqual({ months: ['2026-12'], raw: '01/12/2026 - 31/12/2026' });
    expect(saldo?.openingBalance).toEqual({ minor: 15_000_000, currency: 'IDR' });
    expect(saldo?.closingBalance).toEqual({ minor: 19_920_000, currency: 'IDR' });
    expect(saldo?.totals).toEqual({
      credit: { minor: 25_150_000, currency: 'IDR' },
      debit: { minor: 20_230_000, currency: 'IDR' },
      transactionCount: 6,
    });

    expect(tabungan).toMatchObject({
      provider: 'GoPay',
      variant: 'dompet-digital',
      currency: 'IDR',
      account: 'GoPay Tabungan',
    });
    expect(tabungan?.period).toEqual({ months: ['2026-12'], raw: '01/12/2026 - 31/12/2026' });
    expect(tabungan?.openingBalance).toEqual({ minor: 50_000_000, currency: 'IDR' });
    expect(tabungan?.closingBalance).toEqual({ minor: 55_160_000, currency: 'IDR' });
    expect(tabungan?.totals).toEqual({
      credit: { minor: 10_200_000, currency: 'IDR' },
      debit: { minor: 5_040_000, currency: 'IDR' },
      transactionCount: 4,
    });

    expect(saldo ? validate(saldo) : []).toEqual([]);
    expect(tabungan ? validate(tabungan) : []).toEqual([]);
  });

  it('membaca baris GoPay Saldo lengkap dengan jam, metode, deskripsi, nominal bertanda, dan ID', async () => {
    const result = await readGoPay();
    const saldo = result?.statements[0];

    expect(
      rowsOf(saldo).map((row) => [
        row.date,
        row.time,
        row.paymentMethod,
        row.description,
        row.kind,
        row.entryType,
        row.amount.minor,
        row.externalId,
        row.pages,
      ]),
    ).toEqual([
      [
        '2026-12-02',
        '09:15',
        'QRIS',
        'PEMBAYARAN QRIS KEDAI SINTETIS',
        'debit',
        'payment',
        -3_200_000,
        'GP-20261202-0001',
        [1],
      ],
      [
        '2026-12-05',
        '21:40',
        'GoPay Saldo',
        'TOP UP DARI BANK SINTETIS',
        'credit',
        'topup',
        25_000_000,
        'GP-20261205-0002',
        [1],
      ],
      [
        '2026-12-07',
        '12:05',
        'GoPay Later',
        'PEMBAYARAN GOPAY LATER SINTETIS',
        'debit',
        'payment',
        -12_500_000,
        'GP-20261207-0003',
        [1, 2],
      ],
      [
        '2026-12-10',
        '08:30',
        'QRIS',
        'PEMBAYARAN QRIS TOKO SINTETIS',
        'debit',
        'payment',
        -4_500_000,
        'GP-20261210-0004',
        [2],
      ],
      [
        '2026-12-20',
        '10:00',
        'GoPay Saldo',
        'BUNGA GOPAY SINTETIS',
        'credit',
        'interest',
        150_000,
        'GP-20261220-0005',
        [2],
      ],
      [
        '2026-12-20',
        '10:05',
        'GoPay Saldo',
        'PAJAK BUNGA GOPAY SINTETIS',
        'debit',
        'tax',
        -30_000,
        'GP-20261220-0006',
        [2],
      ],
    ]);
    for (const row of rowsOf(saldo)) {
      expect(row.amount.currency).toBe('IDR');
      expect(row.description).not.toMatch(/Halaman|GOPAY\b.*LAPORAN|SALDO AWAL|TOTAL MASUK/i);
      expect(row.pages.length).toBeGreaterThan(0);
    }
  });

  it('membaca blok GoPay Tabungan terpisah termasuk jam dengan detik dan klasifikasi top-up/pembayaran/bunga/pajak', async () => {
    const result = await readGoPay();
    const tabungan = result?.statements[1];

    expect(
      rowsOf(tabungan).map((row) => [
        row.date,
        row.time,
        row.paymentMethod,
        row.description,
        row.entryType,
        row.amount.minor,
        row.externalId,
        row.pages,
      ]),
    ).toEqual([
      [
        '2026-12-01',
        '08:00',
        'GoPay Saldo',
        'SETORAN DARI GOPAY SALDO SINTETIS',
        'topup',
        10_000_000,
        'GT-20261201-0001',
        [2],
      ],
      [
        '2026-12-15',
        '19:20',
        'GoPay Tabungan',
        'PEMBELIAN SINTETIS DARI TABUNGAN',
        'payment',
        -5_000_000,
        'GT-20261215-0002',
        [3],
      ],
      [
        '2026-12-31',
        '23:59:59',
        'GoPay Tabungan',
        'BUNGA TABUNGAN GOPAY SINTETIS',
        'interest',
        200_000,
        'GT-20261231-0003',
        [3],
      ],
      [
        '2026-12-31',
        '23:59:59',
        'GoPay Tabungan',
        'PAJAK BUNGA TABUNGAN SINTETIS',
        'tax',
        -40_000,
        'GT-20261231-0004',
        [3],
      ],
    ]);
  });

  it('memulihkan ID transaksi yang terpotong lintas baris dan lintas halaman tanpa spasi liar', async () => {
    const result = await readGoPay();
    const saldoRows = rowsOf(result?.statements[0]);

    expect(saldoRows[1]?.externalId).toBe('GP-20261205-0002');
    expect(saldoRows[1]?.pages).toEqual([1]);
    expect(saldoRows[2]?.externalId).toBe('GP-20261207-0003');
    expect(saldoRows[2]?.pages).toEqual([1, 2]);
    for (const statement of result?.statements ?? []) {
      for (const row of statement.rows) {
        expect(row.externalId).toBeDefined();
        expect(row.externalId).toMatch(/^(GP|GT)-\d{8}-\d{4}$/);
        expect(row.externalId).not.toMatch(/\s/);
      }
    }
    expect(JSON.stringify(saldoRows[1])).not.toContain('GP-20261205-00 02');
    expect(JSON.stringify(saldoRows[2])).not.toContain('GP-20261207-00 03');
  });

  it('membaca jam, metode, dan nominal pada baris lanjutan terpisah dari baris tanggal', async () => {
    const result = await readGoPay({ splitFieldsForFirstRow: true }, 'gopay-baris-lanjutan.pdf');
    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    const saldoRows = rowsOf(result?.statements[0]);
    expect(saldoRows).toHaveLength(6);
    expect(saldoRows[0]).toMatchObject({
      date: '2026-12-02',
      time: '09:15',
      paymentMethod: 'QRIS',
      description: 'PEMBAYARAN QRIS KEDAI SINTETIS',
      externalId: 'GP-20261202-0001',
      entryType: 'payment',
      kind: 'debit',
      amount: { minor: -3_200_000, currency: 'IDR' },
      pages: [1],
    });
    expect(result?.statements[1]?.rows).toHaveLength(4);
    expect((result?.statements ?? []).flatMap((statement) => validate(statement))).toEqual([]);
  });

  it('tidak menelan prosa setelah ID transaksi sebagai fragmen ID atau keterangan', async () => {
    const result = await readGoPay({ proseAfterId: true }, 'gopay-prosa-setelah-id.pdf');
    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    const saldoRows = rowsOf(result?.statements[0]);
    expect(saldoRows).toHaveLength(6);
    expect(saldoRows[0]?.externalId).toBe('GP-20261202-0001');
    expect(saldoRows[0]?.description).toBe('PEMBAYARAN QRIS KEDAI SINTETIS');
    expect(saldoRows[1]?.externalId).toBe('GP-20261205-0002');
    expect(JSON.stringify(result)).not.toContain('KETERANGAN TAMBAHAN BUKAN ID');
  });

  it('mempertahankan lanjutan ID lintas halaman saat heading blok yang sama berulang', async () => {
    const result = await readGoPay(
      { repeatBlockHeadingOnPage2: true },
      'gopay-heading-berulang.pdf',
    );
    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    const saldoRows = rowsOf(result?.statements[0]);
    expect(saldoRows).toHaveLength(6);
    expect(saldoRows[2]).toMatchObject({
      externalId: 'GP-20261207-0003',
      pages: [1, 2],
    });
    expect(saldoRows.every((row) => row.externalId?.match(/^(GP|GT)-\d{8}-\d{4}$/))).toBe(true);
  });

  it('membedakan top-up, pembayaran, bunga, dan pajak (pajak bunga diprioritaskan sebagai pajak)', async () => {
    const result = await readGoPay();
    const allRows = (result?.statements ?? []).flatMap((statement) => statement.rows);
    const countByType = (type: string) => allRows.filter((row) => row.entryType === type).length;

    expect(countByType('topup')).toBe(2);
    expect(countByType('payment')).toBe(4);
    expect(countByType('interest')).toBe(2);
    expect(countByType('tax')).toBe(2);
    expect(countByType('other')).toBe(0);
    expect(
      allRows.filter((row) => row.entryType === 'topup').every((row) => row.kind === 'credit'),
    ).toBe(true);
    const taxRows = allRows.filter((row) => row.entryType === 'tax');
    expect(taxRows).toHaveLength(2);
    for (const row of taxRows) {
      expect(row.description).toContain('PAJAK');
      expect(row.description).toContain('BUNGA');
      expect(row.amount.minor).toBeLessThan(0);
    }
    const interestRows = allRows.filter((row) => row.entryType === 'interest');
    expect(interestRows.every((row) => !row.description.includes('PAJAK'))).toBe(true);
    expect(interestRows.every((row) => row.kind === 'credit')).toBe(true);
  });

  it('menandai selisih saldo akhir blok GoPay Saldo tanpa menggagalkan blok GoPay Tabungan', async () => {
    const result = await readGoPay({ mismatchClosing: '999,000.00' }, 'gopay-selisih.pdf');

    expect(result?.status).toBe('warning');
    expect(result?.statements).toHaveLength(2);
    expect(result?.statements[0]?.closingBalance).toEqual({ minor: 99_900_000, currency: 'IDR' });
    expect(result?.warnings).toHaveLength(1);
    expect(result?.warnings[0]).toMatchObject({
      code: 'balance-mismatch',
      expected: { minor: 19_920_000, currency: 'IDR' },
      actual: { minor: 99_900_000, currency: 'IDR' },
      difference: { minor: 79_980_000, currency: 'IDR' },
    });
    expect(result?.warnings[0]?.message).toContain('Rp199.200,00');
    expect(result?.warnings[0]?.message).toContain('Rp999.000,00');
    const statements = result?.statements ?? [];
    expect(statements.map((statement) => validate(statement).length)).toEqual([1, 0]);
  });

  it('membandingkan TOTAL MASUK dan JUMLAH TRANSAKSI terhadap baris lewat validate()', async () => {
    const incoming = await readGoPay(
      { mismatchTotalMasuk: '999,000.00' },
      'gopay-masuk-selisih.pdf',
    );
    const incomingWarning = incoming?.warnings.find((warning) => warning.code === 'total-mismatch');
    expect(incoming?.status).toBe('warning');
    expect(incomingWarning).toMatchObject({
      expected: { minor: 25_150_000, currency: 'IDR' },
      actual: { minor: 99_900_000, currency: 'IDR' },
    });
    expect(incomingWarning?.message).toContain('Rp251.500,00');
    expect(incomingWarning?.message).toContain('Rp999.000,00');
    expect(incoming?.statements[0]?.rows).toHaveLength(6);

    const count = await readGoPay({ mismatchCount: '9' }, 'gopay-jumlah-selisih.pdf');
    const countWarning = count?.warnings.find((warning) => warning.code === 'count-mismatch');
    expect(count?.status).toBe('warning');
    expect(countWarning?.message).toContain('9');
    expect(countWarning?.message).toContain('6');
    expect(count?.statements[0]?.rows).toHaveLength(6);
    const tabunganBlock = count?.statements[1];
    expect(tabunganBlock ? validate(tabunganBlock) : []).toEqual([]);
  });

  it('menandai saldo belum terverifikasi bila ringkasan saldo tidak tersedia, tetap memakai total dan jumlah transaksi', async () => {
    const result = await readGoPay({ omitBalances: true }, 'gopay-tanpa-saldo.pdf');

    expect(result?.status).toBe('warning');
    const [saldo, tabungan] = result?.statements ?? [];
    expect(saldo?.openingBalance).toBeUndefined();
    expect(saldo?.closingBalance).toBeUndefined();
    expect(saldo?.totals).toEqual({
      credit: { minor: 25_150_000, currency: 'IDR' },
      debit: { minor: 20_230_000, currency: 'IDR' },
      transactionCount: 6,
    });
    expect(tabungan?.openingBalance).toBeUndefined();
    expect(tabungan?.closingBalance).toBeUndefined();
    expect(saldo ? validate(saldo).map((warning) => warning.code) : []).toEqual([
      'balance-unverified',
    ]);
    expect(tabungan ? validate(tabungan).map((warning) => warning.code) : []).toEqual([
      'balance-unverified',
    ]);
    expect(result?.warnings.map((warning) => warning.code)).toEqual([
      'balance-unverified',
      'balance-unverified',
    ]);
  });

  it('membiarkan ID transaksi kosong bila baris tidak mencetak ID', async () => {
    const result = await readGoPay({ omitOneId: true }, 'gopay-tanpa-id.pdf');
    const saldo = result?.statements[0];

    expect(result?.status).toBe('ok');
    expect(rowsOf(saldo)).toHaveLength(6);
    expect(saldo?.rows[3]?.externalId).toBeUndefined();
    expect(saldo?.rows[3]?.description).toBe('PEMBAYARAN QRIS TOKO SINTETIS');
    expect(saldo?.rows[3]?.time).toBe('08:30');
    expect(saldo?.rows[3]?.paymentMethod).toBe('QRIS');
    expect(saldo?.rows[2]?.externalId).toBe('GP-20261207-0003');
    expect(saldo?.rows[4]?.externalId).toBe('GP-20261220-0005');
    expect(saldo ? validate(saldo) : []).toEqual([]);
  });

  it('mendeteksi GoPay dari isi tanpa bentrok dengan BCA, SeaBank, Jenius Rekening, maupun Jenius CC', async () => {
    const gopayBytes = buildGoPayStatementPdf();
    const gopayPages = await pagesOf(gopayBytes);
    expect(isGoPayStatement(gopayPages)).toBe(true);
    expect(isGoPayStatement(await pagesOf(buildBcaStatementPdf()))).toBe(false);
    expect(isGoPayStatement(await pagesOf(buildSeaBankStatementPdf()))).toBe(false);
    expect(isGoPayStatement(await pagesOf(buildJeniusStatementPdf({ format: 'lama' })))).toBe(
      false,
    );
    expect(isGoPayStatement(await pagesOf(buildJeniusStatementPdf({ format: 'baru' })))).toBe(
      false,
    );
    expect(isGoPayStatement(await pagesOf(buildJeniusCreditCardPdf()))).toBe(false);

    expect(goPayAdapter.id).toBe('gopay-dompet-digital');
    expect(goPayAdapter.label).toBe('GoPay');
    expect(parseGoPay(gopayPages)).toHaveLength(2);
    expect(parseGoPay(await pagesOf(buildBcaStatementPdf()))).toEqual([]);
    expect(parseGoPay(await pagesOf(buildJeniusCreditCardPdf()))).toEqual([]);
    expect(selectAdapter([goPayAdapter], gopayPages)).toEqual({
      status: 'matched',
      adapter: goPayAdapter,
      variant: 'dompet-digital',
    });

    const results = await readBatch([
      pdfFile(gopayBytes, 'laporan-bca-desember-2026.pdf'),
      pdfFile(buildBcaStatementPdf(), 'gopay-desember-2026.pdf'),
      pdfFile(buildSeaBankStatementPdf(), 'jenius-format-baru.pdf'),
      pdfFile(buildJeniusStatementPdf({ format: 'baru' }), 'gopay-tabungan.pdf'),
      pdfFile(buildJeniusCreditCardPdf(), 'gopay-cc.pdf'),
    ]);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(
      results.map((result) => [
        result.statements[0]?.provider,
        result.statements[0]?.account,
        result.statements[0]?.variant,
      ]),
    ).toEqual([
      ['GoPay', 'GoPay Saldo', 'dompet-digital'],
      ['BCA', 'Rekening Tahapan •••• 0000', 'rekening-tahapan'],
      ['SeaBank', undefined, 'rekening-tabungan'],
      ['Jenius', 'Rekening Utama', 'format-baru'],
      ['Jenius', 'Kartu Kredit', 'format-baru'],
    ]);
    expect(results[0]?.statements).toHaveLength(2);
    expect(results[0]?.statements.flatMap((statement) => statement.rows)).toHaveLength(10);
  });
});
