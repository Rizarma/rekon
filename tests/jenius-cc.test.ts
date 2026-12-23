import { describe, expect, it } from 'vitest';

import { isJeniusCardStatement, jeniusCardAdapter, parseCard } from '../src/adapters/jenius-cc';
import { selectAdapter } from '../src/adapters/registry';
import { jeniusNewAdapter } from '../src/adapters/jenius-new';
import { jeniusOldAdapter } from '../src/adapters/jenius-old';
import { readBatch } from '../src/import';
import { formatMoney, money, type Money, type Page, type Row, type Statement } from '../src/model';
import { extractPdfPages } from '../src/pdf';
import { validate } from '../src/validate';
import {
  buildBcaStatementPdf,
  buildJeniusCreditCardPdf,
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

async function readCard(options = {}, name = 'jenius-cc-sintetis.pdf') {
  const [result] = await readBatch([pdfFile(buildJeniusCreditCardPdf(options), name)]);
  return result;
}

function cardRows(statement: Statement | undefined): Row[] {
  return statement?.rows ?? [];
}

describe('Adapter Jenius Kartu Kredit', () => {
  it('membaca metadata kartu, periode siklus cetak 26, dan lima transaksi utama dari isi', async () => {
    const result = await readCard({}, 'laporan-apa-saja.pdf');
    const statement = result?.statements[0];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(result?.pageCount).toBe(2);
    expect(result?.statements).toHaveLength(1);
    expect(statement).toMatchObject({
      provider: 'Jenius',
      variant: 'format-baru',
      currency: 'IDR',
      account: 'Kartu Kredit',
      cardLast4: '8842',
    });
    expect(statement?.billing).toEqual({
      statementDate: '2026-11-26',
      dueDate: '2026-12-11',
      billingCycleDay: 26,
    });
    expect(statement?.period).toEqual({
      months: ['2026-10', '2026-11'],
      raw: '26/10/2026 - 25/11/2026',
      startDate: '2026-10-26',
      endDate: '2026-11-25',
    });
    expect(statement?.openingBalance).toEqual({ minor: 180_000_000, currency: 'IDR' });
    expect(statement?.closingBalance).toEqual({ minor: 72_212_500, currency: 'IDR' });
    expect(statement?.totals).toEqual({
      debit: { minor: 42_212_500, currency: 'IDR' },
      credit: { minor: 150_000_000, currency: 'IDR' },
    });

    const rows = cardRows(statement);
    expect(rows).toHaveLength(5);
    expect(
      rows.map((row) => [
        row.date,
        row.postedDate,
        row.kind,
        row.entryType,
        row.amount.minor,
        row.description,
        row.pages,
      ]),
    ).toEqual([
      [
        '2026-11-21',
        '2026-11-25',
        'debit',
        'purchase',
        -14_900_000,
        'LANGGANAN KONTEN DIGITAL CONTOH BULANAN',
        [1],
      ],
      ['2026-11-23', '2026-11-25', 'debit', 'purchase', -20_312_500, 'LAYANAN AWAN CONTOH', [1, 2]],
      ['2026-11-05', '2026-11-05', 'credit', 'repayment', 150_000_000, 'PEMBAYARAN TAGIHAN', [2]],
      ['2026-11-25', '2026-11-25', 'debit', 'interest', -4_500_000, 'BUNGA PEMBELIAN', [2]],
      ['2026-11-25', '2026-11-25', 'debit', 'fee', -2_500_000, 'BIAYA ADMINISTRASI', [2]],
    ]);
    expect(rows.every((row) => row.balance === undefined)).toBe(true);
    expect(rows[0]?.originalAmount).toBeUndefined();
    expect(rows[0]?.exchangeRate).toBeUndefined();
    expect(rows[1]?.originalAmount).toEqual({ minor: 1_250, currency: 'USD' });
    expect(rows[1]?.exchangeRate).toEqual({ minor: 1_625_000, currency: 'IDR' });
    expect(rows[1] ? formatMoney(rows[1].exchangeRate as Money) : '').toBe('Rp16.250,00');
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('tidak menyimpan atau membocorkan nomor kartu lengkap; hanya 4 digit terakhir', async () => {
    const result = await readCard({}, 'kartu.pdf');
    const serialized = JSON.stringify(result?.statements);

    expect(result?.statements[0]?.cardLast4).toBe('8842');
    expect(serialized).not.toContain('0000 0000 0000 8842');
    expect(serialized).not.toContain('0000000000008842');
    expect(serialized).not.toContain('000000000000');
    expect(serialized).not.toContain('Nomor Kartu');
    expect(JSON.stringify(result)).not.toContain('%PDF');

    const hidden = await readCard({ hideCardTail: true }, 'kartu-tanpa-ekor.pdf');
    expect(hidden?.statements[0]?.cardLast4).toBeUndefined();
    expect(JSON.stringify(hidden?.statements)).not.toContain('8842');
  });

  it('memisahkan baris ringkasan tagihan dari transaksi dan memakainya hanya untuk validasi', async () => {
    const result = await readCard({}, 'ringkasan.pdf');
    const statement = result?.statements[0];
    const rows = cardRows(statement);

    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.description).not.toMatch(
        /RINGKASAN|TAGIHAN SEBELUMNYA|TAGIHAN BARU|TOTAL PEMBELIAN|TOTAL PEMBAYARAN|TOTAL BUNGA|TOTAL BIAYA/i,
      );
    }
    expect(rows.some((row) => row.amount.minor === 180_000_000)).toBe(false);
    expect(rows.some((row) => row.amount.minor === 72_212_500)).toBe(false);
    expect(rows.some((row) => row.amount.minor === -42_212_500)).toBe(false);
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('menandai saldo tagihan yang tidak cocok memakai konvensi kartu kredit', async () => {
    const result = await readCard({ mismatchClosing: '999,000.00' }, 'kartu-selisih.pdf');
    const statement = result?.statements[0];

    expect(result?.status).toBe('warning');
    expect(result?.warnings).toHaveLength(1);
    expect(result?.warnings[0]).toMatchObject({
      code: 'balance-mismatch',
      expected: { minor: 72_212_500, currency: 'IDR' },
      actual: { minor: 99_900_000, currency: 'IDR' },
      difference: { minor: 27_687_500, currency: 'IDR' },
    });
    expect(result?.warnings[0]?.message).toContain('Rp722.125,00');
    expect(result?.warnings[0]?.message).toContain('Rp999.000,00');
    expect(result?.warnings[0]?.message).toMatch(/purchases, interest, and fees minus repayments/i);
    expect(statement ? validate(statement) : []).toHaveLength(1);
  });

  it('menandai total ringkasan pembelian yang tidak cocok tanpa membuang baris terbaca', async () => {
    const result = await readCard({ mismatchDebitTotal: '400,000.00' }, 'kartu-total-selisih.pdf');
    const statement = result?.statements[0];

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(5);
    const totalWarning = result?.warnings.find((warning) => warning.code === 'total-mismatch');
    expect(totalWarning).toBeDefined();
    expect(totalWarning).toMatchObject({
      expected: { minor: 42_212_500, currency: 'IDR' },
      actual: { minor: 47_000_000, currency: 'IDR' },
    });
    expect(
      validate(statement ?? ({} as Statement)).some((warning) => warning.code === 'total-mismatch'),
    ).toBe(true);
  });

  it('membaca pembelian lintas bulan (Oktober pada tagihan November) dengan periode siklus 26', async () => {
    const result = await readCard({ includeOctoberPurchase: true }, 'kartu-lintas-bulan.pdf');
    const statement = result?.statements[0];
    const rows = cardRows(statement);

    expect(result?.status).toBe('ok');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({
      date: '2026-10-29',
      postedDate: '2026-10-30',
      entryType: 'purchase',
      amount: { minor: -10_000_000, currency: 'IDR' },
      description: 'BELANJA LINTAS BULAN CONTOH',
      pages: [1],
    });
    expect(statement?.period).toMatchObject({
      months: ['2026-10', '2026-11'],
      startDate: '2026-10-26',
      endDate: '2026-11-25',
    });
    expect(statement?.billing?.billingCycleDay).toBe(26);
    expect(statement?.closingBalance).toEqual({ minor: 82_212_500, currency: 'IDR' });
    expect(statement?.totals?.debit).toEqual({ minor: 52_212_500, currency: 'IDR' });
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('menolak baris di luar periode tagihan: tagihan tanggal 26 tidak mencakup akhir bulan', async () => {
    const result = await readCard({ includeOutOfPeriodRow: true }, 'kartu-setelah-cutoff.pdf');
    const statement = result?.statements[0];
    const rows = cardRows(statement);

    expect(result?.status).toBe('warning');
    expect(rows).toHaveLength(5);
    expect(rows.some((row) => row.description.includes('SETELAH CUT OFF'))).toBe(false);
    expect(result?.warnings).toHaveLength(1);
    expect(result?.warnings[0]?.code).toBe('period-mismatch');
    expect(result?.warnings[0]?.page).toBe(2);
    expect(result?.warnings[0]?.message).toContain('26/11');
    expect(result?.warnings[0]?.message).toMatch(/outside the billing period/i);
    expect(result?.warnings[0]?.message).toContain('26/10/2026');
    expect(result?.warnings[0]?.message).toContain('25/11/2026');
    expect(statement?.period?.endDate).toBe('2026-11-25');
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('menyelesaikan tahun dari periode tagihan saat pergantian tahun (Desember pada tagihan Januari)', async () => {
    const result = await readCard({ rollover: true }, 'kartu-januari.pdf');
    const statement = result?.statements[0];
    const rows = cardRows(statement);

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(statement?.period).toEqual({
      months: ['2025-12', '2026-01'],
      raw: '26/12/2025 - 25/01/2026',
      startDate: '2025-12-26',
      endDate: '2026-01-25',
    });
    expect(statement?.billing).toEqual({
      statementDate: '2026-01-26',
      dueDate: '2026-02-11',
      billingCycleDay: 26,
    });
    expect(rows.map((row) => [row.date, row.postedDate, row.entryType, row.amount.minor])).toEqual([
      ['2025-12-28', '2025-12-29', 'purchase', -25_000_000],
      ['2026-01-02', '2026-01-03', 'purchase', -10_000_000],
      ['2026-01-05', '2026-01-05', 'repayment', 50_000_000],
    ]);
    expect(rows.every((row) => !row.date.startsWith('2026-12'))).toBe(true);
    expect(statement?.openingBalance).toEqual({ minor: 100_000_000, currency: 'IDR' });
    expect(statement?.closingBalance).toEqual({ minor: 85_000_000, currency: 'IDR' });
    expect(statement?.totals).toEqual({
      debit: { minor: 35_000_000, currency: 'IDR' },
      credit: { minor: 50_000_000, currency: 'IDR' },
    });
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('memperingatkan pelunasan tanpa rincian pembelian dan tetap menampilkan baris pelunasan', async () => {
    const result = await readCard({ repaymentOnly: true }, 'kartu-pelunasan-saja.pdf');
    const statement = result?.statements[0];
    const rows = cardRows(statement);

    expect(result?.status).toBe('warning');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      date: '2026-11-05',
      kind: 'credit',
      entryType: 'repayment',
      amount: { minor: 150_000_000, currency: 'IDR' },
      description: 'PEMBAYARAN TAGIHAN',
    });
    expect(rows[0]?.pages).toEqual([1]);
    const warning = result?.warnings.find((item) => item.code === 'repayment-without-purchases');
    expect(warning?.message).toBe(
      'A repayment is recorded without purchase details in this file. Purchase details cannot be shown.',
    );
    expect(statement ? validate(statement) : []).toEqual([]);
    expect(statement?.totals).toEqual({ credit: { minor: 150_000_000, currency: 'IDR' } });
    expect(statement?.closingBalance).toEqual({ minor: 30_000_000, currency: 'IDR' });
  });

  it('menandai saldo belum terverifikasi bila saldo tagihan tidak tercantum di berkas', async () => {
    const result = await readCard({ omitBalances: true }, 'kartu-tanpa-saldo.pdf');
    const statement = result?.statements[0];

    expect(result?.status).toBe('warning');
    expect(statement?.openingBalance).toBeUndefined();
    expect(statement?.closingBalance).toBeUndefined();
    expect(statement?.totals).toEqual({
      debit: { minor: 42_212_500, currency: 'IDR' },
      credit: { minor: 150_000_000, currency: 'IDR' },
    });
    expect(statement ? validate(statement).map((warning) => warning.code) : []).toEqual([
      'balance-unverified',
    ]);
    expect(result?.warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
  });

  it('menghilangkan metadata yang tidak tercantum dan membaca nominal asal tanpa kurs', async () => {
    const result = await readCard(
      { omitMetaDates: true, omitRate: true },
      'kartu-tanpa-tanggal.pdf',
    );
    const statement = result?.statements[0];
    const rows = cardRows(statement);

    expect(result?.status).toBe('ok');
    expect(statement?.billing).toEqual({ billingCycleDay: 26 });
    expect(statement?.cardLast4).toBe('8842');
    expect(rows[1]?.originalAmount).toEqual({ minor: 1_250, currency: 'USD' });
    expect(rows[1]?.exchangeRate).toBeUndefined();
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('mendeteksi kartu kredit dari isi tanpa bentrok dengan Jenius Rekening, BCA, atau SeaBank', async () => {
    const cardBytes = buildJeniusCreditCardPdf();
    const cardPages = await pagesOf(cardBytes);
    expect(isJeniusCardStatement(cardPages)).toBe(true);
    expect(isJeniusCardStatement(await pagesOf(buildJeniusStatementPdf({ format: 'lama' })))).toBe(
      false,
    );
    expect(isJeniusCardStatement(await pagesOf(buildJeniusStatementPdf({ format: 'baru' })))).toBe(
      false,
    );
    expect(isJeniusCardStatement(await pagesOf(buildBcaStatementPdf()))).toBe(false);
    expect(isJeniusCardStatement(await pagesOf(buildSeaBankStatementPdf()))).toBe(false);

    expect(parseCard(cardPages)).toHaveLength(1);
    expect(parseCard(cardPages)[0]?.account).toBe('Kartu Kredit');
    expect(parseCard(await pagesOf(buildJeniusStatementPdf({ format: 'baru' })))).toEqual([]);
    expect(
      selectAdapter([jeniusCardAdapter, jeniusOldAdapter, jeniusNewAdapter], cardPages),
    ).toMatchObject({ status: 'matched', variant: 'format-baru' });
    expect(
      selectAdapter(
        [jeniusCardAdapter, jeniusOldAdapter, jeniusNewAdapter],
        await pagesOf(buildJeniusStatementPdf({ format: 'baru' })),
      ),
    ).toMatchObject({ status: 'matched', variant: 'format-baru' });

    const results = await readBatch([
      pdfFile(cardBytes, 'jenius-format-lama-2026.pdf'),
      pdfFile(buildJeniusStatementPdf({ format: 'baru' }), 'kartu-kredit-januari.pdf'),
      pdfFile(buildJeniusStatementPdf({ format: 'lama' }), 'laporan-bca-januari.pdf'),
      pdfFile(buildBcaStatementPdf(), 'seabank-januari.pdf'),
      pdfFile(buildSeaBankStatementPdf(), 'jenius-cc-nov-2026.pdf'),
    ]);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(
      results.map((result) => [
        result.statements[0]?.provider,
        result.statements[0]?.account,
        result.statements[0]?.variant,
      ]),
    ).toEqual([
      ['Jenius', 'Kartu Kredit', 'format-baru'],
      ['Jenius', 'Rekening Utama', 'format-baru'],
      ['Jenius', 'Rekening Utama', 'format-lama'],
      ['BCA', 'Rekening Tahapan •••• 0000', 'rekening-tahapan'],
      ['SeaBank', undefined, 'rekening-tabungan'],
    ]);
    expect(results[0]?.statements[0]?.rows).toHaveLength(5);
    expect(results[1]?.statements[0]?.rows).toHaveLength(5);
  });

  it('tidak menggandakan Total Pembelian/Bunga/Biaya saat Ringkasan Tagihan diulang di beberapa halaman', async () => {
    const result = await readCard({ repeatSummary: true }, 'kartu-ringkasan-berulang.pdf');
    const statement = result?.statements[0];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(statement?.rows).toHaveLength(5);
    expect(statement?.totals).toEqual({
      debit: { minor: 42_212_500, currency: 'IDR' },
      credit: { minor: 150_000_000, currency: 'IDR' },
    });
    expect(statement?.openingBalance).toEqual({ minor: 180_000_000, currency: 'IDR' });
    expect(statement?.closingBalance).toEqual({ minor: 72_212_500, currency: 'IDR' });
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('memformat nilai rupiah pada peringatan konflik Tagihan Sebelumnya, bukan satuan minor', async () => {
    const result = await readCard({ conflictingOpening: '999,000.00' }, 'kartu-konflik-awal.pdf');

    expect(result?.status).toBe('warning');
    expect(result?.warnings).toHaveLength(1);
    const warning = result?.warnings[0];
    expect(warning?.code).toBe('balance-mismatch');
    expect(warning?.message).toContain('Rp999.000,00');
    expect(warning?.message).toContain('Rp1.800.000,00');
    expect(warning?.message).not.toContain('99900000');
    expect(result?.statements[0]?.openingBalance).toEqual({ minor: 180_000_000, currency: 'IDR' });
  });

  it('mempertahankan saldo negatif (lebih bayar) pada Tagihan Baru, Tagihan Sebelumnya, dan saldo baris', async () => {
    const overpay = await readCard({ overpay: true }, 'kartu-lebih-bayar.pdf');
    const overpayStatement = overpay?.statements[0];
    expect(overpay?.status).toBe('ok');
    expect(overpay?.warnings).toEqual([]);
    expect(overpayStatement?.openingBalance).toEqual({ minor: 180_000_000, currency: 'IDR' });
    expect(overpayStatement?.closingBalance).toEqual({ minor: -27_787_500, currency: 'IDR' });
    expect(overpayStatement ? validate(overpayStatement) : []).toEqual([]);

    const rightAt = (text: string, rightEdge: number, width: number): RunSpec => ({
      text,
      x: rightEdge - width,
      width,
    });
    const synthetic: Page[] = [
      makePage(1, [
        { y: 800, runs: [run('JENIUS', 40)] },
        { y: 788, runs: [run('KARTU KREDIT', 40)] },
        { y: 776, runs: [run('LAPORAN TAGIHAN KARTU KREDIT', 40)] },
        { y: 760, runs: [run('Nomor Kartu : 0000 0000 0000 8842', 40)] },
        { y: 746, runs: [run('Mata Uang : IDR', 40)] },
        { y: 732, runs: [run('Periode Tagihan : 26/10/2026 - 25/11/2026', 40)] },
        {
          y: 706,
          runs: [
            run('Tanggal Belanja', 40),
            run('Pembukuan', 130),
            run('Keterangan', 205),
            run('Nominal', 415),
            run('Saldo', 515),
          ],
        },
        {
          y: 686,
          runs: [
            run('21/11', 40),
            run('25/11', 130),
            run('BELANJA PANJANG', 205),
            rightAt('-1,000,000.00', 480, 200),
            rightAt('-500,000.00', 585, 200),
          ],
        },
        { y: 660, runs: [run('Ringkasan Tagihan', 40)] },
        { y: 646, runs: [run('Tagihan Sebelumnya : -50,000.00', 40)] },
        { y: 632, runs: [run('Tagihan Baru : -60,000.00', 40)] },
      ]),
    ];
    const statements = parseCard(synthetic);
    expect(statements).toHaveLength(1);
    const statement = statements[0];
    expect(statement?.warnings).toEqual([]);
    expect(statement?.openingBalance).toEqual({ minor: -5_000_000, currency: 'IDR' });
    expect(statement?.closingBalance).toEqual({ minor: -6_000_000, currency: 'IDR' });
    expect(statement?.rows).toHaveLength(1);
    expect(statement?.rows[0]).toMatchObject({
      date: '2026-11-21',
      description: 'BELANJA PANJANG',
      kind: 'debit',
      amount: { minor: -100_000_000, currency: 'IDR' },
      balance: { minor: -50_000_000, currency: 'IDR' },
    });
  });

  it('mempertahankan validasi rekening biasa: saldo awal ditambah mutasi sama dengan saldo akhir', () => {
    const bankStatement: Statement = {
      provider: 'Uji',
      variant: 'uji',
      currency: 'IDR',
      openingBalance: money(100_000, 'IDR'),
      closingBalance: money(90_000, 'IDR'),
      rows: [
        {
          date: '2026-11-02',
          description: 'BELANJA',
          kind: 'debit',
          amount: money(-10_000, 'IDR'),
          pages: [1],
        },
      ],
      warnings: [],
    };
    expect(validate(bankStatement)).toEqual([]);

    const brokenBank: Statement = { ...bankStatement, closingBalance: money(110_000, 'IDR') };
    expect(validate(brokenBank).map((warning) => warning.code)).toEqual(['balance-mismatch']);
    expect(validate(brokenBank)[0]?.message).toContain(
      'The opening balance plus all transactions gives Rp900,00',
    );
  });
});
