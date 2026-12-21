import { describe, expect, it } from 'vitest';

import { detectSeaBankVariant, parseSeaBank } from '../src/adapters/seabank';
import type { Page } from '../src/model';
import { validate } from '../src/validate';
import {
  makePage,
  run,
  seaBankContinuation,
  seaBankHeader,
  seaBankRow,
  seaBankSummary,
  seaBankText,
} from './support/pages';

function seaBankStatementPages(): Page[] {
  const page1 = makePage(1, [
    ...seaBankHeader(1, 2),
    seaBankRow(700, '01/01/2026', 'SALDO AWAL', { saldo: '1,000,000.00' }),
    seaBankRow(684, '02/01/2026', 'TRANSFER KE REKENING TABUNGAN LAIN', {
      keluar: '250,000.00',
      saldo: '750,000.00',
    }),
    seaBankText(672, 'A/N NASABAH CONTOH'),
    seaBankRow(656, '03/01/2026', 'PEMBAYARAN TIKET PESAWAT', {
      keluar: '125,000.00',
      saldo: '625,000.00',
    }),
    seaBankRow(640, '04/01/2026', 'BUNGA TABUNGAN', {
      masuk: '12,500.00',
      saldo: '637,500.00',
    }),
    seaBankRow(624, '05/01/2026', 'PAJAK BUNGA', { keluar: '2,500.00', saldo: '635,000.00' }),
    seaBankRow(608, '06/01/2026', 'TRANSFER DARI REKENING LAIN', {
      masuk: '500,000.00',
      saldo: '1,135,000.00',
    }),
    seaBankRow(592, '07/01/2026', 'PEMBAYARAN BELANJA ONLINE'),
    seaBankText(52, 'Dicetak tanggal 31/01/2026'),
  ]);
  const page2 = makePage(2, [
    ...seaBankHeader(2, 2),
    seaBankContinuation(684, 'TOKO SINTETIS CONTOH', {
      keluar: '75,500.00',
      saldo: '1,059,500.00',
    }),
    seaBankRow(668, '08/01/2026', 'BUNGA TABUNGAN', {
      masuk: '3,000.00',
      saldo: '1,062,500.00',
    }),
    seaBankRow(652, '09/01/2026', 'PAJAK BUNGA', { keluar: '600.00', saldo: '1,061,900.00' }),
    seaBankSummary(620, 'SALDO AWAL', '1,000,000.00'),
    seaBankSummary(606, 'TOTAL MASUK', '515,500.00'),
    seaBankSummary(592, 'TOTAL KELUAR', '453,600.00'),
    seaBankSummary(578, 'SALDO AKHIR', '1,061,900.00'),
    seaBankSummary(564, 'JUMLAH TRANSAKSI', '8'),
    seaBankText(52, 'Dicetak tanggal 31/01/2026'),
  ]);
  return [page1, page2];
}

function otherBankPage(): Page {
  return makePage(1, [
    { y: 800, runs: [run('PT BANK LAIN Tbk', 40)] },
    { y: 786, runs: [run('LAPORAN REKENING TABUNGAN', 40)] },
    { y: 772, runs: [run('Mata Uang : IDR', 40)] },
    {
      y: 744,
      runs: [
        run('Tanggal', 40),
        run('Keterangan', 95),
        run('Keluar', 318),
        run('Masuk', 420),
        run('Saldo', 515),
      ],
    },
    seaBankRow(720, '02/01/2026', 'TRANSFER KE BANK LAIN', {
      keluar: '250,000.00',
      saldo: '750,000.00',
    }),
  ]);
}

describe('parseSeaBank', () => {
  it('mengenali laporan SeaBank dari isi dan menolak laporan bank lain', () => {
    const pages = [
      makePage(1, [
        ...seaBankHeader(1, 1),
        seaBankRow(690, '01/01/2026', 'SALDO AWAL', { saldo: '1,000,000.00' }),
        seaBankRow(676, '02/01/2026', 'TRANSFER KE REKENING LAIN', {
          keluar: '250,000.00',
          saldo: '750,000.00',
        }),
        seaBankRow(662, '03/01/2026', 'BUNGA TABUNGAN', {
          masuk: '12,500.00',
          saldo: '762,500.00',
        }),
      ]),
    ];

    const statements = parseSeaBank(pages);

    expect(statements).toHaveLength(1);
    const statement = statements[0];
    expect(statement).toMatchObject({
      provider: 'SeaBank',
      variant: 'rekening-tabungan',
      currency: 'IDR',
    });
    expect(statement?.period).toEqual({ months: ['2026-01'], raw: '01/01/2026 - 31/01/2026' });
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(76250000);
    expect(statement?.rows.map((row) => [row.date, row.kind, row.entryType])).toEqual([
      ['2026-01-02', 'debit', 'transfer'],
      ['2026-01-03', 'credit', 'interest'],
    ]);
    expect(validate(statement!)).toEqual([]);

    expect(parseSeaBank([otherBankPage()])).toEqual([]);
    expect(parseSeaBank([])).toEqual([]);
  });

  it('memetakan arah debit dan kredit dari posisi kolom Keluar/Masuk, termasuk saat urutan kolom ditukar', () => {
    const normal = makePage(1, [
      ...seaBankHeader(1, 1),
      seaBankRow(690, '02/01/2026', 'TRANSFER KELUAR', {
        keluar: '250,000.00',
        saldo: '750,000.00',
      }),
      seaBankRow(676, '03/01/2026', 'TRANSFER MASUK', {
        masuk: '500,000.00',
        saldo: '1,250,000.00',
      }),
    ]);
    const swapped = makePage(1, [
      ...seaBankHeader(1, 1, { swappedColumns: true }),
      seaBankRow(
        690,
        '02/01/2026',
        'TRANSFER KELUAR',
        { keluar: '250,000.00', saldo: '750,000.00' },
        { swappedColumns: true },
      ),
      seaBankRow(
        676,
        '03/01/2026',
        'TRANSFER MASUK',
        { masuk: '500,000.00', saldo: '1,250,000.00' },
        { swappedColumns: true },
      ),
    ]);

    for (const page of [normal, swapped]) {
      const [statement] = parseSeaBank([page]);
      expect(statement?.rows.map((row) => [row.kind, row.amount.minor])).toEqual([
        ['debit', -25000000],
        ['credit', 50000000],
      ]);
      expect(statement?.rows[0]?.amount.minor).toBeLessThan(0);
      expect(statement?.rows[1]?.amount.minor).toBeGreaterThan(0);
      expect(statement?.openingBalance).toBeUndefined();
      expect(statement?.closingBalance?.minor).toBe(125000000);
      expect(validate(statement!).map((warning) => warning.code)).toEqual(['balance-unverified']);
    }
  });

  it('mengklasifikasikan transfer, pembayaran, bunga, dan pajak dari keterangan serta arah kolom', () => {
    const page = makePage(1, [
      ...seaBankHeader(1, 1),
      seaBankRow(700, '01/01/2026', 'SALDO AWAL', { saldo: '10,000,000.00' }),
      seaBankRow(686, '02/01/2026', 'TRANSFER KE BANK LAIN', {
        keluar: '100,000.00',
        saldo: '9,900,000.00',
      }),
      seaBankRow(672, '03/01/2026', 'PEMBAYARAN LISTRIK', {
        keluar: '50,000.00',
        saldo: '9,850,000.00',
      }),
      seaBankRow(658, '04/01/2026', 'BUNGA TABUNGAN', {
        masuk: '12,500.00',
        saldo: '9,862,500.00',
      }),
      seaBankRow(644, '05/01/2026', 'PAJAK BUNGA', {
        keluar: '2,500.00',
        saldo: '9,860,000.00',
      }),
      seaBankRow(630, '06/01/2026', 'PEMBELIAN PULSA', {
        keluar: '25,000.00',
        saldo: '9,835,000.00',
      }),
      seaBankRow(616, '07/01/2026', 'KOREKSI SALDO', { masuk: '15,000.00', saldo: '9,850,000.00' }),
      seaBankRow(602, '08/01/2026', 'TRANSFER DARI TEMAN', {
        masuk: '200,000.00',
        saldo: '10,050,000.00',
      }),
      seaBankRow(588, '09/01/2026', 'PAJAK TRANSAKSI', {
        keluar: '1,000.00',
        saldo: '10,049,000.00',
      }),
    ]);

    const [statement] = parseSeaBank([page]);

    expect(statement?.rows.map((row) => [row.entryType, row.kind])).toEqual([
      ['transfer', 'debit'],
      ['payment', 'debit'],
      ['interest', 'credit'],
      ['tax', 'debit'],
      ['payment', 'debit'],
      ['other', 'credit'],
      ['transfer', 'credit'],
      ['tax', 'debit'],
    ]);
    expect(statement?.rows[2]?.amount.minor).toBe(1250000);
    expect(statement?.rows[3]?.amount.minor).toBe(-250000);
    expect(validate(statement!)).toEqual([]);
  });

  it('membaca dua halaman dengan header berulang, keterangan multibaris lintas halaman, ringkasan, dan saldo berjalan', () => {
    const [statement] = parseSeaBank(seaBankStatementPages());

    expect(statement).toBeDefined();
    expect(statement?.provider).toBe('SeaBank');
    expect(statement?.variant).toBe('rekening-tabungan');
    expect(statement?.period).toEqual({ months: ['2026-01'], raw: '01/01/2026 - 31/01/2026' });
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(106190000);
    expect(statement?.totals).toEqual({
      credit: { minor: 51550000, currency: 'IDR' },
      debit: { minor: 45360000, currency: 'IDR' },
      transactionCount: 8,
    });
    expect(
      statement?.rows.map((row) => [row.date, row.kind, row.entryType, row.amount.minor]),
    ).toEqual([
      ['2026-01-02', 'debit', 'transfer', -25000000],
      ['2026-01-03', 'debit', 'payment', -12500000],
      ['2026-01-04', 'credit', 'interest', 1250000],
      ['2026-01-05', 'debit', 'tax', -250000],
      ['2026-01-06', 'credit', 'transfer', 50000000],
      ['2026-01-07', 'debit', 'payment', -7550000],
      ['2026-01-08', 'credit', 'interest', 300000],
      ['2026-01-09', 'debit', 'tax', -60000],
    ]);
    expect(statement?.rows[0]).toMatchObject({
      description: 'TRANSFER KE REKENING TABUNGAN LAIN A/N NASABAH CONTOH',
      balance: { minor: 75000000, currency: 'IDR' },
      pages: [1],
    });
    expect(statement?.rows[5]).toMatchObject({
      date: '2026-01-07',
      description: 'PEMBAYARAN BELANJA ONLINE TOKO SINTETIS CONTOH',
      kind: 'debit',
      entryType: 'payment',
      amount: { minor: -7550000, currency: 'IDR' },
      balance: { minor: 105950000, currency: 'IDR' },
      pages: [1, 2],
    });
    expect(statement?.rows[7]).toMatchObject({
      date: '2026-01-09',
      description: 'PAJAK BUNGA',
      entryType: 'tax',
      balance: { minor: 106190000, currency: 'IDR' },
      pages: [2],
    });
    expect(
      statement?.rows.every((row) => !/KELUAR|MASUK|TANGGAL|KETERANGAN/i.test(row.description)),
    ).toBe(true);
    expect(statement?.warnings).toEqual([]);
    expect(validate(statement!)).toEqual([]);
  });

  it('menandai selisih saldo, total, dan jumlah transaksi dari footer ringkasan tanpa membuang transaksi', () => {
    const page = makePage(1, [
      ...seaBankHeader(1, 1),
      seaBankRow(700, '01/01/2026', 'SALDO AWAL', { saldo: '1,000,000.00' }),
      seaBankRow(686, '02/01/2026', 'TRANSFER MASUK', {
        masuk: '500,000.00',
        saldo: '1,500,000.00',
      }),
      seaBankRow(672, '03/01/2026', 'PEMBAYARAN LISTRIK', {
        keluar: '100,000.00',
        saldo: '1,400,000.00',
      }),
      seaBankSummary(640, 'SALDO AKHIR', '1,450,000.00'),
      seaBankSummary(626, 'TOTAL MASUK', '600,000.00'),
      seaBankSummary(612, 'TOTAL KELUAR', '100,000.00'),
      seaBankSummary(598, 'JUMLAH TRANSAKSI', '3'),
    ]);

    const [statement] = parseSeaBank([page]);
    const codes = validate(statement!).map((warning) => warning.code);

    expect(statement?.rows).toHaveLength(2);
    expect(statement?.closingBalance?.minor).toBe(145000000);
    expect(statement?.totals).toEqual({
      credit: { minor: 60000000, currency: 'IDR' },
      debit: { minor: 10000000, currency: 'IDR' },
      transactionCount: 3,
    });
    expect(codes).toContain('balance-mismatch');
    expect(codes).toContain('total-mismatch');
    expect(codes).toContain('count-mismatch');
    const balanceWarning = validate(statement!).find(
      (warning) => warning.code === 'balance-mismatch',
    );
    expect(balanceWarning?.message).toContain('Rp1.400.000,00');
    expect(balanceWarning?.message).toContain('Rp1.450.000,00');
  });

  it('menandai saldo belum terverifikasi bila laporan tidak memuat saldo tanpa mengarang nilai', () => {
    const page = makePage(1, [
      ...seaBankHeader(1, 1),
      seaBankRow(700, '02/01/2026', 'TRANSFER MASUK', { masuk: '500,000.00' }),
      seaBankRow(686, '03/01/2026', 'PEMBAYARAN LISTRIK', { keluar: '100,000.00' }),
      seaBankSummary(650, 'TOTAL MASUK', '500,000.00'),
      seaBankSummary(636, 'TOTAL KELUAR', '100,000.00'),
      seaBankSummary(622, 'JUMLAH TRANSAKSI', '2'),
    ]);

    const [statement] = parseSeaBank([page]);

    expect(statement?.rows).toHaveLength(2);
    expect(statement?.openingBalance).toBeUndefined();
    expect(statement?.closingBalance).toBeUndefined();
    expect(statement?.rows.every((row) => row.balance === undefined)).toBe(true);
    expect(validate(statement!)).toEqual([
      {
        code: 'balance-unverified',
        severity: 'warning',
        message:
          'Data saldo tidak tersedia atau tidak lengkap; pemeriksaan saldo belum dapat dilakukan.',
      },
    ]);
  });

  it('menolak menebak tahun untuk tanggal pendek saat PERIODE tidak ada, tetapi tetap membaca tanggal lengkap', () => {
    const shortDates = makePage(1, [
      ...seaBankHeader(1, 1, { period: null }),
      seaBankSummary(700, 'SALDO AWAL', '1,000,000.00'),
      seaBankRow(686, '02/01', 'TRANSFER MASUK', { masuk: '500,000.00' }),
      seaBankRow(672, '03/01', 'PAJAK BUNGA', { keluar: '2,500.00' }),
    ]);
    const fullDates = makePage(1, [
      ...seaBankHeader(1, 1, { period: null }),
      seaBankSummary(700, 'SALDO AWAL', '1,000,000.00'),
      seaBankRow(686, '02/01/2026', 'TRANSFER MASUK', {
        masuk: '500,000.00',
        saldo: '1,500,000.00',
      }),
    ]);

    const [shortStatement] = parseSeaBank([shortDates]);
    expect(shortStatement?.rows).toEqual([]);
    expect(shortStatement?.openingBalance?.minor).toBe(100000000);
    const shortCodes = [...(shortStatement?.warnings ?? []), ...validate(shortStatement!)].map(
      (warning) => warning.code,
    );
    expect(shortCodes).toContain('period-missing');
    expect(shortCodes).toContain('no-transactions');
    expect(shortCodes).not.toContain('balance-mismatch');

    const [fullStatement] = parseSeaBank([fullDates]);
    expect(fullStatement?.period).toBeUndefined();
    expect(fullStatement?.rows).toHaveLength(1);
    expect(fullStatement?.rows[0]).toMatchObject({ date: '2026-01-02', kind: 'credit' });
  });

  it('melewati baris tanpa nominal atau bernominal tidak terbaca dengan peringatan, bukan menebak', () => {
    const page = makePage(1, [
      ...seaBankHeader(1, 1),
      seaBankRow(700, '02/01/2026', 'TRANSAKSI TANPA NOMINAL'),
      seaBankRow(686, '03/01/2026', 'PEMBAYARAN LISTRIK', {
        keluar: '100,000.00',
        saldo: '900,000.00',
      }),
      seaBankRow(672, '04/01/2026', 'TRANSFER MASUK', {
        masuk: '12,34,56',
        saldo: '1,900,000.00',
      }),
      seaBankRow(658, '05/01/2026', 'BUNGA TABUNGAN', {
        masuk: '5,000.00',
        saldo: '905,000.00',
      }),
    ]);

    const [statement] = parseSeaBank([page]);
    const codes = (statement?.warnings ?? []).map((warning) => warning.code);

    expect(statement?.rows.map((row) => [row.date, row.entryType, row.amount.minor])).toEqual([
      ['2026-01-03', 'payment', -10000000],
      ['2026-01-05', 'interest', 500000],
    ]);
    expect(codes).toContain('missing-amount');
    expect(codes).toContain('invalid-amount');
  });

  it('menentukan varian SeaBank dari judul dan menolak dua judul varian yang bertentangan', () => {
    const koran = makePage(1, [
      ...seaBankHeader(1, 1, { title: 'LAPORAN REKENING KORAN' }),
      seaBankRow(690, '02/01/2026', 'TRANSFER MASUK', { masuk: '500,000.00' }),
    ]);
    const ambiguous = makePage(1, [
      ...seaBankHeader(1, 1, { title: 'LAPORAN REKENING KORAN' }),
      seaBankText(768, 'LAPORAN REKENING TABUNGAN'),
      seaBankRow(690, '02/01/2026', 'TRANSFER MASUK', { masuk: '500,000.00' }),
    ]);

    expect(parseSeaBank([koran])[0]?.variant).toBe('rekening-koran');
    expect(parseSeaBank([ambiguous])).toEqual([]);
    expect(detectSeaBankVariant([ambiguous])).toEqual({
      status: 'ambiguous',
      variants: ['rekening-koran', 'rekening-tabungan'],
    });
  });

  it('hanya menganggap header/footer sebagai baris berulang, bukan baris tubuh tabel', () => {
    const footer = seaBankText(60, 'Dokumen sintetis tanpa data nyata');
    const repeatedBody = (y: number) => seaBankContinuation(y, 'A/N NASABAH CONTOH');
    const pages = [
      makePage(1, [
        ...seaBankHeader(1, 2),
        seaBankRow(690, '02/01/2026', 'TRANSFER KE REKENING LAIN', {
          keluar: '250,000.00',
          saldo: '750,000.00',
        }),
        repeatedBody(676),
        seaBankRow(660, '03/01/2026', 'TRANSFER KE REKENING LAIN', {
          keluar: '125,000.00',
          saldo: '625,000.00',
        }),
        repeatedBody(646),
        footer,
      ]),
      makePage(2, [
        ...seaBankHeader(2, 2),
        seaBankRow(690, '04/01/2026', 'TRANSFER KE REKENING LAIN', {
          keluar: '75,000.00',
          saldo: '550,000.00',
        }),
        repeatedBody(676),
        footer,
      ]),
    ];

    const [statement] = parseSeaBank(pages);
    expect(statement?.rows).toHaveLength(3);
    expect(statement?.rows.map((row) => row.description)).toEqual([
      'TRANSFER KE REKENING LAIN A/N NASABAH CONTOH',
      'TRANSFER KE REKENING LAIN A/N NASABAH CONTOH',
      'TRANSFER KE REKENING LAIN A/N NASABAH CONTOH',
    ]);
    expect(JSON.stringify(statement)).not.toContain('Dokumen sintetis tanpa data nyata');
    expect(statement?.warnings).toEqual([]);
  });

  it('mengklasifikasikan angka panjang rata kanan berdasarkan tepi kanan ke kolom Keluar/Masuk/Saldo', () => {
    const page = makePage(1, [
      ...seaBankHeader(1, 1),
      {
        y: 690,
        runs: [
          run('02/01/2026', 40),
          run('TRANSFER MASUK PANJANG', 95),
          { text: '1,000,000.00', x: 494 - 180, width: 180 },
          { text: '9,000,000.00', x: 588 - 200, width: 200 },
        ],
      },
    ]);

    const [statement] = parseSeaBank([page]);
    expect(statement?.warnings).toEqual([]);
    expect(statement?.rows).toHaveLength(1);
    expect(statement?.rows[0]).toMatchObject({
      date: '2026-01-02',
      description: 'TRANSFER MASUK PANJANG',
      kind: 'credit',
      amount: { minor: 100_000_000, currency: 'IDR' },
      balance: { minor: 900_000_000, currency: 'IDR' },
    });
  });

  it('mengembalikan daftar kosong untuk halaman kosong', () => {
    expect(parseSeaBank([])).toEqual([]);
  });
});
