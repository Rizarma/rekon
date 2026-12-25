import { describe, expect, it } from 'vitest';

import { analyzeEvents, type AnalysisReport } from '../src/analysis/events';
import { analyzeMonthly, type MonthlyAnalysisInput } from '../src/analysis/monthly';
import { analyzeOwnership, withTransferDecision } from '../src/analysis/ownership';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
  type Warning,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';

function rp(amount: number): number {
  return Math.round(amount * 100);
}

function row(
  date: string,
  minor: number,
  description: string,
  entryType: MutationEntryType,
  overrides: Partial<Row> = {},
): Row {
  return {
    date,
    description,
    kind: minor >= 0 ? 'credit' : 'debit',
    entryType,
    amount: money(minor),
    pages: [1],
    ...overrides,
  };
}

function statement(rows: Row[], overrides: Partial<Statement> = {}): Statement {
  return {
    provider: 'Bank Contoh',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    account: 'Rekening Contoh A',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows,
    warnings: [],
    ...overrides,
  };
}

function report(
  key: string,
  key_2: string,
  statements?: Statement[],
  warnings: Warning[] = [],
): { key: string; id: string; result: ImportResult } {
  const result: ImportResult = {
    fileName: `contoh-${key_2}.pdf`,
    status: warnings.length > 0 ? 'warning' : 'ok',
    statements: statements ?? [statement([])],
    warnings,
    pageCount: 2,
    fingerprint: key.padEnd(64, '4').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function analyze(
  reports: AnalysisReport[],
  partial: Partial<Omit<MonthlyAnalysisInput, 'reports' | 'events' | 'rules' | 'ownership'>> & {
    rules?: Rules;
  } = {},
) {
  const rules = partial.rules ?? emptyRules();
  const events = analyzeEvents(reports, rules).events;
  const ownership = analyzeOwnership(events, rules);
  return {
    events,
    rules,
    ownership,
    summary: analyzeMonthly({
      events,
      rules,
      ownership,
      reports,
      month: '2026-12',
      currency: 'IDR',
      project: 'semua',
      ...partial,
    }),
  };
}

describe('Ringkasan bulanan #13: Tanggal belanja vs Arus kas', () => {
  it('menghitung pembelian kartu Oktober sebagai Pengeluaran Oktober dan pelunasan November sebagai Arus kas November tanpa menambah Pengeluaran', () => {
    const reports = [
      report('kartu', 'kartu-oktober', [
        statement([row('2026-10-20', -rp(500_000), 'KOPI KEDAI CONTOH', 'purchase')], {
          provider: 'Bank Kartu',
          variant: 'tagihan-bulanan',
          account: 'Kartu Contoh',
          billing: { statementDate: '2026-10-26', billingCycleDay: 26 },
          period: {
            months: ['2026-10'],
            raw: '26/09/2026 - 25/10/2026',
            startDate: '2026-09-26',
            endDate: '2026-10-25',
          },
        }),
      ]),
      report('bank', 'bank-november', [
        statement([row('2026-11-10', -rp(500_000), 'PEMBAYARAN KARTU KREDIT', 'repayment')], {
          period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
        }),
      ]),
    ];
    const events = analyzeEvents(reports, emptyRules()).events;
    const ownership = analyzeOwnership(events, emptyRules());
    const common = { events, rules: emptyRules(), ownership, reports };
    const october = analyzeMonthly({
      ...common,
      month: '2026-10',
      currency: 'IDR',
      project: 'semua',
    });
    const november = analyzeMonthly({
      ...common,
      month: '2026-11',
      currency: 'IDR',
      project: 'semua',
    });

    expect(october.expense.totalMinor).toBe(BigInt(rp(500_000)));
    expect(october.expense.categories.map((item) => item.categoryId)).toEqual(['makan-minum']);
    expect(october.cashFlow.combined.outflowMinor).toBe(0n);
    expect(october.cashFlow.principalRepaymentMinor).toBe(0n);
    expect(october.income.totalMinor).toBe(0n);

    expect(november.expense.totalMinor).toBe(0n);
    expect(november.income.totalMinor).toBe(0n);
    expect(november.expense.categories).toEqual([]);
    expect(november.cashFlow.principalRepaymentMinor).toBe(BigInt(rp(500_000)));
    expect(november.cashFlow.combined.outflowMinor).toBe(BigInt(rp(500_000)));
    expect(november.cashFlow.combined.inflowMinor).toBe(0n);
    const bankAccount = november.cashFlow.accounts.find(
      (item) => item.label === 'Rekening Contoh A',
    );
    expect(bankAccount?.outflowMinor).toBe(BigInt(rp(500_000)));
    expect(bankAccount?.netMinor).toBe(-BigInt(rp(500_000)));
  });

  it('memasukkan langganan tahunan penuh pada bulan Tanggal belanja tanpa amortisasi ke bulan lain', () => {
    const reports = [
      report('des', 'desember', [
        statement([
          row('2026-12-05', -rp(1_200_000), 'LANGGANAN TAHUNAN SINTETIS', 'payment', {
            pages: [2],
          }),
        ]),
      ]),
    ];
    const events = analyzeEvents(reports, emptyRules()).events;
    const ownership = analyzeOwnership(events, emptyRules());
    const common = { events, rules: emptyRules(), ownership, reports };
    const december = analyzeMonthly({
      ...common,
      month: '2026-12',
      currency: 'IDR',
      project: 'semua',
    });
    const january = analyzeMonthly({
      ...common,
      month: '2027-01',
      currency: 'IDR',
      project: 'semua',
    });

    expect(december.expense.totalMinor).toBe(BigInt(rp(1_200_000)));
    expect(december.expense.categories).toHaveLength(1);
    expect(december.expense.categories[0]?.categoryId).toBe('langganan');
    expect(december.expense.categories[0]?.amountMinor).toBe(BigInt(rp(1_200_000)));
    expect(december.expense.categories[0]?.percentage).toBe(100);
    expect(january.expense.totalMinor).toBe(0n);
    expect(january.expense.categories).toEqual([]);
  });

  it('memisahkan Bunga & biaya dari Pemasukan dan Pengeluaran lalu menampilkan keempat rinciannya', () => {
    const reports = [
      report('des', 'desember', [
        statement([
          row('2026-12-01', rp(8_000_000), 'GAJI SINTETIS', 'transfer'),
          row('2026-12-02', rp(50_000), 'BUNGA TABUNGAN', 'interest'),
          row('2026-12-03', -rp(10_000), 'BUNGA PINJAMAN', 'interest'),
          row('2026-12-04', -rp(2_500), 'BIAYA ADMINISTRASI', 'fee'),
          row('2026-12-05', -rp(1_000), 'PAJAK BUNGA', 'tax'),
          row('2026-12-06', -rp(45_000), 'KOPI KEDAI CONTOH', 'payment'),
        ]),
      ]),
    ];
    const { summary } = analyze(reports);

    expect(summary.income.totalMinor).toBe(BigInt(rp(8_000_000)));
    expect(summary.income.transactionCount).toBe(1);
    expect(summary.expense.totalMinor).toBe(
      BigInt(rp(45_000) + rp(10_000) + rp(2_500) + rp(1_000)),
    );
    expect(summary.expense.transactionCount).toBe(4);
    expect(summary.expense.categories).toHaveLength(1);
    expect(summary.expense.categories[0]).toMatchObject({
      categoryId: 'makan-minum',
      amountMinor: BigInt(rp(45_000)),
      percentage: 100,
    });
    expect(summary.interestFee.rows).toEqual([
      {
        kind: 'interest-paid',
        label: 'Bunga dibayar',
        direction: 'out',
        amountMinor: BigInt(rp(10_000)),
      },
      { kind: 'fees', label: 'Biaya', direction: 'out', amountMinor: BigInt(rp(2_500)) },
      {
        kind: 'interest-received',
        label: 'Bunga diterima',
        direction: 'in',
        amountMinor: BigInt(rp(50_000)),
      },
      { kind: 'tax', label: 'Pajak bunga', direction: 'out', amountMinor: BigInt(rp(1_000)) },
    ]);
    expect(summary.interestFee.outgoingMinor).toBe(BigInt(rp(13_500)));
    expect(summary.interestFee.incomingMinor).toBe(BigInt(rp(50_000)));
    expect(summary.cashFlow.combined.inflowMinor).toBe(BigInt(rp(8_050_000)));
    expect(summary.cashFlow.combined.outflowMinor).toBe(
      BigInt(rp(45_000) + rp(10_000) + rp(2_500) + rp(1_000)),
    );
    expect(summary.cashFlow.combined.netMinor).toBe(BigInt(rp(8_050_000) - rp(58_500)));
  });

  it('mengeluarkan Transfer internal dari Arus kas gabungan tetapi mempertahankannya per rekening, dan biaya admin tetap Pengeluaran', () => {
    const reports = [
      report('a', 'rekening-a', [
        statement([
          row(
            '2026-12-10',
            -rp(500_000),
            'TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B',
            'transfer',
          ),
          row('2026-12-10', -rp(2_500), 'BIAYA ADMINISTRASI TRANSFER', 'fee'),
        ]),
      ]),
      report('b', 'rekening-b', [
        statement(
          [row('2026-12-10', rp(500_000), 'TRANSFER MASUK DARI REKENING CONTOH A', 'transfer')],
          { account: 'Rekening Contoh B' },
        ),
      ]),
    ];
    const { summary } = analyze(reports);

    expect(summary.expense.totalMinor).toBe(BigInt(rp(2_500)));
    expect(summary.expense.categories).toEqual([]);
    expect(summary.income.totalMinor).toBe(0n);
    expect(summary.cashFlow.combined.inflowMinor).toBe(0n);
    expect(summary.cashFlow.combined.outflowMinor).toBe(BigInt(rp(2_500)));
    const accountA = summary.cashFlow.accounts.find((item) => item.label === 'Rekening Contoh A');
    const accountB = summary.cashFlow.accounts.find((item) => item.label === 'Rekening Contoh B');
    expect(accountA?.outflowMinor).toBe(BigInt(rp(502_500)));
    expect(accountA?.inflowMinor).toBe(0n);
    expect(accountB?.inflowMinor).toBe(BigInt(rp(500_000)));
    expect(accountB?.outflowMinor).toBe(0n);
    expect(summary.interestFee.rows).toEqual([
      {
        kind: 'fees',
        label: 'Biaya',
        direction: 'out',
        amountMinor: BigInt(rp(2_500)),
      },
    ]);
  });

  it('memisahkan Dana belum terlacak dari Pengeluaran dan memasukkannya ke Arus kas', () => {
    const reports = [
      report('des', 'desember', [
        statement([row('2026-12-15', -rp(200_000), 'TARIK TUNAI ATM', 'other')]),
      ]),
    ];
    const { summary } = analyze(reports);

    expect(summary.expense.totalMinor).toBe(0n);
    expect(summary.untracked.totalMinor).toBe(BigInt(rp(200_000)));
    expect(summary.untracked.transactionCount).toBe(1);
    expect(summary.untracked.accounts).toEqual([
      { label: 'Rekening Contoh A', amountMinor: BigInt(rp(200_000)), count: 1 },
    ]);
    expect(summary.cashFlow.combined.outflowMinor).toBe(BigInt(rp(200_000)));
    expect(summary.cashFlow.combined.netMinor).toBe(-BigInt(rp(200_000)));
  });

  it('memisahkan penarikan tunai eksplisit dari Spending dan Dana belum terlacak', () => {
    const reports = [
      report('des', 'desember', [
        statement([
          row('2026-12-06', -rp(45_000), 'KOPI KEDAI CONTOH', 'payment'),
          row('2026-12-10', -rp(200_000), 'TARIK TUNAI ATM', 'other'),
          row('2026-12-11', -rp(100_000), 'TOP UP GOPAY', 'topup'),
        ]),
      ]),
    ];
    const events = analyzeEvents(reports, emptyRules()).events;
    const cash = events.find((event) => event.description === 'TARIK TUNAI ATM')!;
    const rules = withTransferDecision(
      emptyRules(),
      cash.id,
      'withdrawal',
      '2026-12-22T06:20:00.000Z',
    );
    const ownership = analyzeOwnership(events, rules);
    const summary = analyzeMonthly({
      events,
      rules,
      ownership,
      reports,
      month: '2026-12',
      currency: 'IDR',
      project: 'semua',
    });

    expect(summary.expense.totalMinor).toBe(BigInt(rp(45_000)));
    expect(summary.untracked.totalMinor).toBe(BigInt(rp(100_000)));
    expect(summary.withdrawal).toEqual({
      totalMinor: BigInt(rp(200_000)),
      transactionCount: 1,
      accounts: [{ label: 'Rekening Contoh A', amountMinor: BigInt(rp(200_000)), count: 1 }],
    });
    expect(summary.cashFlow.combined.outflowMinor).toBe(BigInt(rp(345_000)));
  });

  it('memisahkan per mata uang tanpa konversi kurs', () => {
    const reports = [
      report('idr', 'idr', [
        statement([row('2026-12-06', -rp(45_000), 'KOPI KEDAI CONTOH', 'payment')]),
      ]),
      report('usd', 'usd', [
        statement(
          [
            {
              date: '2026-12-07',
              description: 'COFFEE SHOP CONTOH',
              kind: 'debit',
              entryType: 'payment',
              amount: money(-1250, 'USD'),
              pages: [1],
            },
          ],
          { currency: 'USD', account: 'Rekening USD Contoh' },
        ),
      ]),
    ];
    const { events, ownership, rules } = analyze(reports);
    const idr = analyzeMonthly({
      events,
      rules,
      ownership,
      reports,
      month: '2026-12',
      currency: 'IDR',
      project: 'semua',
    });
    const usd = analyzeMonthly({
      events,
      rules,
      ownership,
      reports,
      month: '2026-12',
      currency: 'USD',
      project: 'semua',
    });

    expect(idr.currency).toBe('IDR');
    expect(idr.expense.totalMinor).toBe(BigInt(rp(45_000)));
    expect(idr.expense.categories[0]?.categoryId).toBe('makan-minum');
    expect(usd.currency).toBe('USD');
    expect(usd.expense.totalMinor).toBe(1250n);
    expect(usd.expense.categories).toHaveLength(1);
    expect(usd.expense.categories[0]?.amountMinor).toBe(1250n);
    expect(usd.cashFlow.combined.outflowMinor).toBe(1250n);
  });

  it('menyaring hanya kartu Pengeluaran dan rincian Kategorinya saat filter Penanda proyek aktif', () => {
    const reports = [
      report('des', 'desember', [
        statement([
          row('2026-12-06', -rp(45_000), 'KOPI PROYEK A', 'payment'),
          row('2026-12-07', -rp(25_000), 'KOPI PRIBADI', 'payment'),
          row('2026-12-01', rp(8_000_000), 'GAJI SINTETIS', 'transfer'),
        ]),
      ]),
    ];
    const events = analyzeEvents(reports, emptyRules()).events;
    const tagged = events.find((event) => event.description === 'KOPI PROYEK A')!;
    const rules: Rules = {
      ...emptyRules(),
      projectTags: { [tagged.id]: 'Proyek Contoh A' },
      projectTagNames: ['Proyek Contoh A'],
    };
    const ownership = analyzeOwnership(events, rules);
    const common = { events, rules, ownership, reports, month: '2026-12', currency: 'IDR' };
    const all = analyzeMonthly({ ...common, project: 'semua' });
    const filtered = analyzeMonthly({ ...common, project: 'Proyek Contoh A' });
    const withoutTag = analyzeMonthly({ ...common, project: 'tanpa' });

    expect(all.expense.totalMinor).toBe(BigInt(rp(70_000)));
    expect(all.expense.categories).toHaveLength(1);
    expect(filtered.expense.totalMinor).toBe(BigInt(rp(45_000)));
    expect(filtered.expense.categories[0]?.amountMinor).toBe(BigInt(rp(45_000)));
    expect(filtered.income.totalMinor).toBe(BigInt(rp(8_000_000)));
    expect(filtered.cashFlow.combined).toEqual(all.cashFlow.combined);
    expect(withoutTag.expense.totalMinor).toBe(BigInt(rp(25_000)));
  });

  it('menghitung cakupan laporan dari laporan yang menyumbang transaksi pada bulan dan mata uang terpilih', () => {
    const reports = [
      report('des', 'desember', [statement([row('2026-12-06', -rp(45_000), 'KOPI', 'payment')])]),
      report('nov', 'november', [
        statement([row('2026-11-06', -rp(25_000), 'KOPI LAMA', 'payment')], {
          period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
        }),
      ]),
    ];
    const { summary } = analyze(reports);
    expect(summary.coverage.reportCount).toBe(1);
    expect(summary.coverage.reportKeys).toEqual(['des']);
  });
});

describe('Ringkasan bulanan #13: Hasil sementara dan keputusan tertunda', () => {
  it('menampilkan alasan periode kosong saat bulan belum punya laporan', () => {
    const reports = [
      report('des', 'desember', [statement([row('2026-12-06', -rp(45_000), 'KOPI', 'payment')])]),
    ];
    const { summary } = analyze(reports, { month: '2026-09' });
    expect(summary.provisionalReasons.map((item) => item.kind)).toEqual(['coverage-gap']);
    expect(summary.provisionalReasons[0]?.message).toBe(
      'Belum ada data laporan untuk sebagian atau seluruh bulan ini. Ringkasan hanya mencakup periode yang datanya tersedia.',
    );
  });

  it('menampilkan alasan saldo tidak cocok dengan daftar berkas terdampak', () => {
    const warnings: Warning[] = [
      {
        code: 'balance-mismatch',
        severity: 'warning',
        message: 'Saldo tidak cocok.',
        expected: money(rp(100_000)),
        actual: money(rp(90_000)),
      },
    ];
    const reports = [
      report(
        'des',
        'desember-selisih',
        [statement([row('2026-12-06', -rp(45_000), 'KOPI', 'payment')])],
        warnings,
      ),
    ];
    const { summary } = analyze(reports);
    const reason = summary.provisionalReasons.find((item) => item.kind === 'balance-mismatch');
    expect(reason?.message).toBe(
      'Saldo awal, uang masuk, dan uang keluar di salah satu laporan tidak sesuai dengan saldo akhirnya. Angka yang bermasalah belum masuk total terverifikasi.',
    );
    expect(reason?.reportFiles).toEqual(['contoh-desember-selisih.pdf']);
  });

  it('menampilkan alasan batas cetak tagihan kartu sebelum akhir bulan dari data periode', () => {
    const reports = [
      report('bank', 'bank-desember', [
        statement([row('2026-12-01', rp(8_000_000), 'GAJI SINTETIS', 'transfer')]),
      ]),
      report('kartu', 'kartu-desember', [
        statement([row('2026-12-10', -rp(45_000), 'KOPI KEDAI CONTOH', 'purchase')], {
          provider: 'Bank Kartu',
          variant: 'tagihan-bulanan',
          account: 'Kartu Contoh',
          billing: { statementDate: '2026-12-26', billingCycleDay: 26 },
          period: {
            months: ['2026-12'],
            raw: '26/11/2026 - 25/12/2026',
            startDate: '2026-11-26',
            endDate: '2026-12-25',
          },
        }),
      ]),
    ];
    const { summary } = analyze(reports);
    const reason = summary.provisionalReasons.find((item) => item.kind === 'billing-cutoff');
    expect(reason?.message).toBe(
      'Tagihan kartu ini mencakup transaksi sampai 25 Des 2026. Belanja setelah tanggal itu mungkin belum tercakup dalam ringkasan.',
    );
    // Rekening kartu belum menutup 26-31 Des, jadi celah cakupan per rekening tetap dilaporkan.
    expect(summary.provisionalReasons.some((item) => item.kind === 'coverage-gap')).toBe(true);
  });

  it('menampilkan alasan pelunasan kartu tanpa rincian pembelian', () => {
    const reports = [
      report('bank', 'bank-november', [
        statement([row('2026-11-10', -rp(500_000), 'PEMBAYARAN KARTU KREDIT', 'repayment')], {
          period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
        }),
      ]),
    ];
    const { summary } = analyze(reports, { month: '2026-11' });
    const reason = summary.provisionalReasons.find(
      (item) => item.kind === 'repayment-without-details',
    );
    expect(reason?.message).toBe(
      'Pelunasan kartu tercatat di Arus kas. Rincian kartu belum tersedia, sehingga tanggal dan nominal belanjanya belum bisa diperiksa.',
    );
  });

  it('menampilkan beberapa alasan sekaligus sebagai daftar dan tidak menampilkan banner bila tidak ada pemicu', () => {
    const warnings: Warning[] = [
      { code: 'balance-mismatch', severity: 'warning', message: 'Saldo tidak cocok.' },
    ];
    const reports = [
      report(
        'bank',
        'bank-desember',
        [
          statement([
            row('2026-12-01', rp(8_000_000), 'GAJI SINTETIS', 'transfer'),
            row('2026-12-10', -rp(50_000_000), 'PEMBAYARAN KARTU KREDIT', 'repayment'),
          ]),
        ],
        warnings,
      ),
    ];
    const { summary } = analyze(reports);
    expect(summary.provisionalReasons.map((item) => item.kind)).toEqual([
      'balance-mismatch',
      'repayment-without-details',
    ]);

    const cleanReports = [
      report('bersih', 'bersih', [statement([row('2026-12-06', -rp(45_000), 'KOPI', 'payment')])]),
    ];
    const clean = analyze(cleanReports).summary;
    expect(clean.provisionalReasons).toEqual([]);
  });

  it('menghitung kandidat duplikat, pasangan GoPay-Gojek, dan transfer perlu ditinjau yang memengaruhi angka', () => {
    const reports = [
      report('des', 'desember', [
        statement([
          row('2026-12-10', -rp(500_000), 'TRANSFER KE REK-CONTOH-02 A/N REKENING B', 'transfer'),
        ]),
      ]),
    ];
    const { summary } = analyze(reports, {
      duplicates: [{ date: '2026-12-06', amount: money(-rp(45_000)) }],
      matches: [{ date: '2026-12-07', amount: money(-rp(78_500)) }],
    });
    expect(summary.coverage.pendingDuplicateCount).toBe(1);
    expect(summary.coverage.pendingMatchCount).toBe(1);
    expect(summary.coverage.pendingTransferCount).toBe(1);
    const messages = summary.provisionalReasons.map((item) => item.message);
    expect(messages).toContain(
      '1 kandidat duplikat belum ditinjau. Untuk sementara, masing-masing dihitung terpisah.',
    );
    expect(messages).toContain('1 pasangan GoPay-Gojek belum ditinjau.');
    expect(messages).toContain(
      '1 transfer keluar belum ditandai dan ditampilkan sebagai Perlu ditinjau di Arus kas.',
    );
    expect(summary.expense.totalMinor).toBe(0n);
    expect(summary.cashFlow.combined.outflowMinor).toBe(BigInt(rp(500_000)));
    expect(summary.cashFlow.daily.find((item) => item.day === 10)).toMatchObject({
      inflowMinor: 0n,
      outflowMinor: BigInt(rp(500_000)),
      inflowCount: 0,
      outflowCount: 1,
    });
  });
});

describe('Ringkasan bulanan: arus kas harian untuk grafik kalender', () => {
  it('memecah arus kas terverifikasi per tanggal dan menyertakan hari tanpa transaksi', () => {
    const reports = [
      report('des', 'desember', [
        statement([
          row('2026-12-01', rp(8_000_000), 'GAJI SINTETIS', 'transfer'),
          row('2026-12-02', rp(50_000), 'BUNGA TABUNGAN', 'interest'),
          row('2026-12-04', -rp(2_500), 'BIAYA ADMINISTRASI', 'fee'),
          row('2026-12-06', -rp(45_000), 'KOPI KEDAI CONTOH', 'payment'),
          row('2026-12-06', -rp(25_000), 'BELANJA TOKO CONTOH', 'payment'),
        ]),
      ]),
    ];
    const { summary } = analyze(reports);
    const daily = summary.cashFlow.daily;

    expect(daily).toHaveLength(31);
    expect(daily.map((item) => item.day)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    expect(daily[0]).toEqual({
      day: 1,
      inflowMinor: BigInt(rp(8_000_000)),
      outflowMinor: 0n,
      inflowCount: 1,
      outflowCount: 0,
    });
    expect(daily[1]).toEqual({
      day: 2,
      inflowMinor: BigInt(rp(50_000)),
      outflowMinor: 0n,
      inflowCount: 1,
      outflowCount: 0,
    });
    expect(daily[2]).toEqual({
      day: 3,
      inflowMinor: 0n,
      outflowMinor: 0n,
      inflowCount: 0,
      outflowCount: 0,
    });
    expect(daily[3]).toEqual({
      day: 4,
      inflowMinor: 0n,
      outflowMinor: BigInt(rp(2_500)),
      inflowCount: 0,
      outflowCount: 1,
    });
    expect(daily[5]).toEqual({
      day: 6,
      inflowMinor: 0n,
      outflowMinor: BigInt(rp(70_000)),
      inflowCount: 0,
      outflowCount: 2,
    });
    expect(daily.reduce((sum, item) => sum + item.inflowMinor, 0n)).toBe(
      summary.cashFlow.combined.inflowMinor,
    );
    expect(daily.reduce((sum, item) => sum + item.outflowMinor, 0n)).toBe(
      summary.cashFlow.combined.outflowMinor,
    );
  });

  it('mengecualikan transfer internal dan pembelian kartu dari arus kas harian, tetapi menghitung pelunasan kartu pada tanggalnya', () => {
    const reports = [
      report('kartu', 'kartu-desember', [
        statement([row('2026-12-06', -rp(100_000), 'KOPI KARTU CONTOH', 'purchase')], {
          provider: 'Bank Kartu',
          variant: 'tagihan-bulanan',
          account: 'Kartu Contoh',
          billing: { statementDate: '2026-12-26', billingCycleDay: 26 },
          period: { months: ['2026-12'], raw: '26/11/2026 - 25/12/2026' },
        }),
      ]),
      report('bank-a', 'rekening-a', [
        statement([
          row(
            '2026-12-10',
            -rp(500_000),
            'TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B',
            'transfer',
          ),
          row('2026-12-10', -rp(2_500), 'BIAYA ADMINISTRASI TRANSFER', 'fee'),
          row('2026-12-11', rp(900_000), 'GAJI SINTETIS', 'transfer'),
        ]),
      ]),
      report('bank-b', 'rekening-b', [
        statement(
          [row('2026-12-10', rp(500_000), 'TRANSFER MASUK DARI REKENING CONTOH A', 'transfer')],
          { account: 'Rekening Contoh B' },
        ),
      ]),
      report('nov', 'november', [
        statement([row('2026-11-10', -rp(400_000), 'PEMBAYARAN KARTU KREDIT', 'repayment')], {
          period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
        }),
      ]),
    ];
    const { summary } = analyze(reports);
    const daily = summary.cashFlow.daily;

    // Pembelian kartu tanggal 6 Desember bukan Cash out sampai pelunasan.
    expect(daily[5]).toEqual({
      day: 6,
      inflowMinor: 0n,
      outflowMinor: 0n,
      inflowCount: 0,
      outflowCount: 0,
    });
    // Transfer internal Rp500.000 tidak masuk arus kas; hanya biaya admin Rp2.500.
    expect(daily[9]).toEqual({
      day: 10,
      inflowMinor: 0n,
      outflowMinor: BigInt(rp(2_500)),
      inflowCount: 0,
      outflowCount: 1,
    });
    expect(daily[10]).toEqual({
      day: 11,
      inflowMinor: BigInt(rp(900_000)),
      outflowMinor: 0n,
      inflowCount: 1,
      outflowCount: 0,
    });
    expect(summary.cashFlow.combined.inflowMinor).toBe(BigInt(rp(900_000)));
    expect(summary.cashFlow.combined.outflowMinor).toBe(BigInt(rp(2_500)));
    expect(daily.reduce((sum, item) => sum + item.inflowMinor, 0n)).toBe(
      summary.cashFlow.combined.inflowMinor,
    );
    expect(daily.reduce((sum, item) => sum + item.outflowMinor, 0n)).toBe(
      summary.cashFlow.combined.outflowMinor,
    );

    const november = analyze(reports, { month: '2026-11' }).summary;
    expect(november.cashFlow.daily[9]).toEqual({
      day: 10,
      inflowMinor: 0n,
      outflowMinor: BigInt(rp(400_000)),
      inflowCount: 0,
      outflowCount: 1,
    });
    expect(november.cashFlow.daily.reduce((sum, item) => sum + item.outflowMinor, 0n)).toBe(
      november.cashFlow.combined.outflowMinor,
    );
  });

  it('menyediakan panjang hari sesuai bulan kalender dan daftar kosong saat bulan tidak valid', () => {
    const reports = [
      report('des', 'desember', [statement([row('2026-12-06', -rp(45_000), 'KOPI', 'payment')])]),
    ];

    const february = analyze(reports, { month: '2026-02' }).summary;
    expect(february.cashFlow.daily).toHaveLength(28);
    expect(february.cashFlow.daily.every((item) => item.inflowMinor === 0n)).toBe(true);
    expect(analyze(reports, { month: '2028-02' }).summary.cashFlow.daily).toHaveLength(29);
    expect(analyze(reports, { month: '' }).summary.cashFlow.daily).toEqual([]);
  });
});
