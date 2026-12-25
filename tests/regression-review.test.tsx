import { readFileSync } from 'node:fs';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { EstimatesSection, type ReportEntry } from '../src/App';
import { analyzeEvents, type AnalysisReport } from '../src/analysis/events';
import { analyzeFlow, type FlowAnalysisInput, type FlowMapVM } from '../src/analysis/flow';
import { analyzeMatching, applyMatchesToEvents } from '../src/analysis/matching';
import {
  analyzeMonthly,
  type MonthlyAnalysisInput,
  type MonthlySummaryVM,
} from '../src/analysis/monthly';
import {
  analyzeOwnership,
  withRememberedAccount,
  withTransferDecision,
} from '../src/analysis/ownership';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
  type Warning,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';
import { SinyalShell } from '../src/ui/SinyalShell';
import { buildFilterOptions } from '../src/ui/filters';
import { HomeView } from '../src/views/HomeView';
import { StoredRulesPanel } from '../src/views/StoredRulesPanel';
import { TransaksiView } from '../src/views/TransaksiView';

function rp(amount: number): number {
  return Math.round(amount * 100);
}

function row(
  date: string,
  minor: number,
  description: string,
  entryType: MutationEntryType = minor >= 0 ? 'transfer' : 'payment',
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
  fileName: string,
  statements: Statement[],
  warnings: Warning[] = [],
): AnalysisReport {
  const result: ImportResult = {
    fileName,
    status: warnings.length > 0 ? 'warning' : 'ok',
    statements,
    warnings,
    pageCount: 3,
    fingerprint: key.padEnd(64, 'a').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function entryFor(reportData: AnalysisReport): ReportEntry {
  return {
    key: reportData.key,
    id: reportData.id,
    result: reportData.result,
    saveState: 'saved',
  };
}

function buildMonthly(
  reports: AnalysisReport[],
  overrides: Partial<MonthlyAnalysisInput> = {},
): MonthlySummaryVM {
  const rules = overrides.rules ?? emptyRules();
  const events = overrides.events ?? analyzeEvents(reports, rules).events;
  const ownership = overrides.ownership ?? analyzeOwnership(events, rules);
  return analyzeMonthly({
    events,
    rules,
    ownership,
    reports,
    month: '2026-12',
    currency: 'IDR',
    project: 'semua',
    ...overrides,
  });
}

function buildFlow(
  reports: AnalysisReport[],
  overrides: Partial<FlowAnalysisInput> = {},
): FlowMapVM {
  const rules = overrides.rules ?? emptyRules();
  const events = overrides.events ?? analyzeEvents(reports, rules).events;
  const ownership = overrides.ownership ?? analyzeOwnership(events, rules);
  return analyzeFlow({
    events,
    rules,
    ownership,
    reports,
    month: '2026-12',
    currency: 'IDR',
    project: 'semua',
    ...overrides,
  });
}

describe('Regresi review: laporan gagal validasi ditahan dari total terverifikasi', () => {
  it('menahan Pengeluaran, Pemasukan, Arus kas, Bunga & biaya, dan Dana belum terlacak dari laporan balance/total/count mismatch', () => {
    const clean = report('bersih', 'contoh-bersih.pdf', [
      statement(
        [
          row('2026-12-01', rp(1_000_000), 'GAJI BERSIH', 'transfer'),
          row('2026-12-02', -rp(25_000), 'KOPI BERSIH', 'payment'),
        ],
        { account: 'Rekening Bersih' },
      ),
    ]);
    const mismatches: { code: Warning['code']; key: string; name: string }[] = [
      { code: 'balance-mismatch', key: 'rusak-saldo', name: 'rusak-saldo.pdf' },
      { code: 'total-mismatch', key: 'rusak-total', name: 'rusak-total.pdf' },
      { code: 'count-mismatch', key: 'rusak-count', name: 'rusak-count.pdf' },
    ];
    const badReports = mismatches.map(({ code, key, name }) =>
      report(
        key,
        name,
        [
          statement(
            [
              row('2026-12-01', rp(9_000_000), 'GAJI RUSAK', 'transfer'),
              row('2026-12-02', -rp(45_000), 'KOPI RUSAK', 'payment'),
              row('2026-12-03', -rp(2_500), 'BIAYA ADMINISTRASI RUSAK', 'fee'),
              row('2026-12-04', rp(50_000), 'BUNGA RUSAK', 'interest'),
              row('2026-12-05', -rp(200_000), 'TARIK TUNAI RUSAK', 'other'),
            ],
            { account: `Rekening Rusak ${key}` },
          ),
        ],
        [{ code, severity: 'warning', message: 'Laporan gagal validasi.' }],
      ),
    );
    const reports = [clean, ...badReports];
    const summary = buildMonthly(reports);
    const flow = buildFlow(reports);

    expect(summary.expense.totalMinor).toBe(BigInt(rp(25_000)));
    expect(summary.income.totalMinor).toBe(BigInt(rp(1_000_000)));
    expect(summary.cashFlow.combined.inflowMinor).toBe(BigInt(rp(1_000_000)));
    expect(summary.cashFlow.combined.outflowMinor).toBe(BigInt(rp(25_000)));
    expect(summary.cashFlow.accounts.map((account) => account.label)).toEqual(['Rekening Bersih']);
    expect(summary.interestFee.rows).toEqual([]);
    expect(summary.untracked.totalMinor).toBe(0n);
    expect(summary.expense.categories.map((category) => category.categoryName)).toEqual([
      'Makan & minum',
    ]);
    const reason = summary.provisionalReasons.find((item) => item.kind === 'balance-mismatch');
    expect(reason?.reportFiles).toEqual(['rusak-saldo.pdf', 'rusak-total.pdf', 'rusak-count.pdf']);
    expect(summary.coverage.reportCount).toBe(4);

    expect(flow.metrics.expenseMinor).toBe(BigInt(rp(25_000)));
    expect(flow.metrics.internalTransferMinor).toBe(0n);
    expect(flow.nodes.some((node) => node.label.includes('Rusak'))).toBe(false);
    expect(flow.links.every((link) => !link.id.includes('Rusak'))).toBe(true);
    expect(flow.links.map((link) => link.kind).sort()).toEqual(['expense', 'income']);
  });
});

describe('Regresi review: hapus laporan Gojek saat semua pesanan cocok (#10)', () => {
  function matchingReports() {
    const gopay = report('gopay', 'contoh-gopay.pdf', [
      statement(
        [
          row('2026-12-12', -rp(78_500), 'PEMBAYARAN QRIS TOKO CONTOH', 'payment', {
            time: '19:02',
            paymentMethod: 'QRIS',
          }),
        ],
        { provider: 'GoPay', variant: 'dompet-digital', account: 'GoPay Saldo' },
      ),
    ]);
    const gojek = report('gojek', 'contoh-riwayat-gojek.pdf', [
      statement(
        [
          {
            date: '2026-12-12',
            time: '19:05',
            description: 'Toko Contoh',
            kind: 'debit',
            entryType: 'payment',
            service: 'GoFood',
            paymentMethod: 'GoPay',
            externalId: 'ORD-CONTOH-001',
            amount: money(-rp(78_500)),
            pages: [2],
          },
        ],
        {
          provider: 'Gojek',
          variant: 'riwayat-pesanan',
          kind: 'estimate',
          account: undefined,
        },
      ),
    ]);
    return { gopay, gojek };
  }

  it('tetap menampilkan nama berkas dan tombol Hapus laporan saat semua pesanan sudah berpasangan', () => {
    const { gopay, gojek } = matchingReports();
    const matching = analyzeMatching([gopay, gojek], emptyRules());
    const html = renderToStaticMarkup(
      <EstimatesSection
        entries={[entryFor(gojek)]}
        matchingAnalysis={matching}
        onRequestDelete={() => undefined}
      />,
    );
    expect(html).toContain('contoh-riwayat-gojek.pdf');
    expect(html).toContain('All 1 orders in this file match a GoPay payment. Details are in');
    expect(html).toContain('Delete report');
    expect(html).toMatch(
      /<button[^>]*class="[^"]*card-delete[^"]*"[^>]*>[\s\S]*?Delete report<\/button>/,
    );
    expect(html).not.toMatch(
      /<button[^>]*disabled[^>]*class="[^"]*card-delete[^"]*"|<button[^>]*class="[^"]*card-delete[^"]*"[^>]*disabled/,
    );
  });
});

describe('Regresi review: pemicu Hasil sementara di monthly (#13)', () => {
  it('tidak memicu repayment-without-details bila pembelian kartu ada di bulan sebelumnya', () => {
    const card = report('kartu', 'kartu-oktober.pdf', [
      statement([row('2026-10-20', -rp(500_000), 'KOPI KEDAI CONTOH', 'purchase')], {
        provider: 'Bank Kartu',
        variant: 'tagihan-bulanan',
        account: 'Kartu Contoh',
        billing: { statementDate: '2026-10-31', billingCycleDay: 1 },
        period: {
          months: ['2026-10'],
          raw: 'OKTOBER 2026',
          startDate: '2026-10-01',
          endDate: '2026-10-31',
        },
      }),
    ]);
    const bank = report('bank', 'bank-november.pdf', [
      statement([row('2026-11-10', -rp(500_000), 'PEMBAYARAN KARTU KREDIT', 'repayment')], {
        period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
      }),
    ]);
    const november = buildMonthly([card, bank], { month: '2026-11' });
    expect(
      november.provisionalReasons.some((item) => item.kind === 'repayment-without-details'),
    ).toBe(false);
    expect(november.cashFlow.principalRepaymentMinor).toBe(BigInt(rp(500_000)));
    expect(november.expense.totalMinor).toBe(0n);

    const noCardDetails = buildMonthly([bank], { month: '2026-11' });
    expect(
      noCardDetails.provisionalReasons.some((item) => item.kind === 'repayment-without-details'),
    ).toBe(true);
  });

  it('memeriksa celah cakupan per rekening meskipun rekening lain sudah penuh', () => {
    const full = statement([row('2026-12-01', rp(1_000_000), 'GAJI', 'transfer')], {
      account: 'Rekening Lengkap',
      period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    });
    const partial = statement([row('2026-12-10', -rp(45_000), 'KOPI', 'payment')], {
      account: 'Rekening Sebagian',
      period: {
        months: ['2026-12'],
        raw: '01/12/2026 - 15/12/2026',
        startDate: '2026-12-01',
        endDate: '2026-12-15',
      },
    });
    const partialSummary = buildMonthly([
      report('lengkap', 'lengkap.pdf', [full]),
      report('sebagian', 'sebagian.pdf', [partial]),
    ]);
    expect(partialSummary.provisionalReasons.some((item) => item.kind === 'coverage-gap')).toBe(
      true,
    );

    const missingOther = buildMonthly([
      report('lengkap', 'lengkap.pdf', [full]),
      report('nov', 'november.pdf', [
        statement([row('2026-11-10', -rp(30_000), 'KOPI LAMA', 'payment')], {
          account: 'Rekening Hilang Desember',
          period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
        }),
      ]),
    ]);
    expect(missingOther.provisionalReasons.some((item) => item.kind === 'coverage-gap')).toBe(true);

    const complete = buildMonthly([
      report('lengkap', 'lengkap.pdf', [full]),
      report('sebagian', 'sebagian.pdf', [
        statement([row('2026-12-10', -rp(45_000), 'KOPI', 'payment')], {
          account: 'Rekening Sebagian',
          period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
        }),
      ]),
    ]);
    expect(complete.provisionalReasons.some((item) => item.kind === 'coverage-gap')).toBe(false);
  });

  it('tidak memicu billing-cutoff bila statement siklus berikutnya menutup sisa hari sampai akhir bulan', () => {
    const bank = report('bank', 'bank-desember.pdf', [
      statement([row('2026-12-01', rp(8_000_000), 'GAJI', 'transfer')]),
    ]);
    const cycleOne = statement([row('2026-12-10', -rp(45_000), 'KOPI', 'purchase')], {
      provider: 'Bank Kartu',
      variant: 'tagihan-bulanan',
      account: 'Kartu Contoh',
      cardLast4: '4242',
      billing: { statementDate: '2026-12-26', billingCycleDay: 26 },
      period: {
        months: ['2026-12'],
        raw: '26/11/2026 - 25/12/2026',
        startDate: '2026-11-26',
        endDate: '2026-12-25',
      },
    });
    const withoutNext = buildMonthly([bank, report('kartu-1', 'kartu-1.pdf', [cycleOne])]);
    expect(withoutNext.provisionalReasons.some((item) => item.kind === 'billing-cutoff')).toBe(
      true,
    );

    const cycleTwo = statement([], {
      provider: 'Bank Kartu',
      variant: 'tagihan-bulanan',
      account: 'Kartu Contoh',
      cardLast4: '4242',
      billing: { statementDate: '2027-01-26', billingCycleDay: 26 },
      period: {
        months: ['2026-12', '2027-01'],
        raw: '26/12/2026 - 25/01/2027',
        startDate: '2026-12-26',
        endDate: '2027-01-25',
      },
    });
    const withNext = buildMonthly([
      bank,
      report('kartu-1', 'kartu-1.pdf', [cycleOne]),
      report('kartu-2', 'kartu-2.pdf', [cycleTwo]),
    ]);
    expect(withNext.provisionalReasons.some((item) => item.kind === 'billing-cutoff')).toBe(false);
    expect(withNext.provisionalReasons.some((item) => item.kind === 'coverage-gap')).toBe(false);
  });
});

describe('Regresi review: pelunasan pokok kartu dan Bunga diterima (#13/#12)', () => {
  it('mengenali debit pelunasan kartu kredit dari bank non-Jenius-CC dan tidak menghitungnya sebagai Pengeluaran', () => {
    const bank = report('bank', 'bank-desember.pdf', [
      statement([
        row('2026-12-01', rp(8_000_000), 'GAJI', 'transfer'),
        row('2026-12-05', -rp(45_000), 'KOPI', 'payment'),
        row('2026-12-10', -rp(500_000), 'PEMBAYARAN KARTU KREDIT', 'payment'),
        row('2026-12-15', rp(50_000), 'BUNGA TABUNGAN', 'interest'),
      ]),
    ]);
    const summary = buildMonthly([bank]);
    expect(summary.expense.totalMinor).toBe(BigInt(rp(45_000)));
    expect(summary.income.totalMinor).toBe(BigInt(rp(8_000_000)));
    expect(summary.cashFlow.principalRepaymentMinor).toBe(BigInt(rp(500_000)));
    expect(summary.cashFlow.combined.outflowMinor).toBe(BigInt(rp(545_000)));
    expect(summary.cashFlow.combined.inflowMinor).toBe(BigInt(rp(8_050_000)));
    expect(summary.interestFee.rows).toEqual([
      {
        kind: 'interest-received',
        label: 'Bunga diterima',
        direction: 'in',
        amountMinor: BigInt(rp(50_000)),
      },
    ]);

    const flow = buildFlow([bank]);
    expect(flow.metrics.expenseMinor).toBe(BigInt(rp(45_000)));
    expect(flow.links.some((link) => link.kind === 'principal-repayment')).toBe(true);
    expect(
      flow.links.some(
        (link) => link.kind === 'expense' && link.amountMinor === BigInt(rp(500_000)),
      ),
    ).toBe(false);
    expect(flow.links.find((link) => link.kind === 'principal-repayment')?.roleNote).toBe(
      'Credit card principal repayment. It reduces cash and debt, not Spending.',
    );
  });

  it('mencocokkan debit bank tanpa kata kartu kredit dengan kredit repayment kartu kredit dan menghitungnya sekali', () => {
    const bank = report('bank', 'bank-november.pdf', [
      statement([row('2026-11-10', -rp(500_000), 'TRANSFER KE REK-CONTOH-02', 'transfer')], {
        period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
      }),
    ]);
    const card = report('kartu', 'kartu-november.pdf', [
      statement([row('2026-11-10', rp(500_000), 'PEMBAYARAN KARTU KREDIT', 'repayment')], {
        provider: 'Bank Kartu',
        variant: 'tagihan-bulanan',
        account: 'Kartu Contoh',
        billing: { statementDate: '2026-11-25', billingCycleDay: 26 },
        period: {
          months: ['2026-11'],
          raw: '26/10/2026 - 25/11/2026',
          startDate: '2026-10-26',
          endDate: '2026-11-25',
        },
      }),
    ]);
    const summary = buildMonthly([bank, card], { month: '2026-11' });
    expect(summary.expense.totalMinor).toBe(0n);
    expect(summary.income.totalMinor).toBe(0n);
    expect(summary.cashFlow.principalRepaymentMinor).toBe(BigInt(rp(500_000)));
    expect(summary.cashFlow.combined.outflowMinor).toBe(BigInt(rp(500_000)));

    const flow = buildFlow([bank, card], { month: '2026-11' });
    const principal = flow.links.filter((link) => link.kind === 'principal-repayment');
    expect(principal).toHaveLength(1);
    expect(principal[0]?.amountMinor).toBe(BigInt(rp(500_000)));
    expect(principal[0]?.transactionCount).toBe(1);
    expect(principal[0]?.transactions[0]?.evidenceIncoming?.length).toBe(1);
    expect(flow.metrics.expenseMinor).toBe(0n);
  });

  it('menampilkan Bunga diterima dan Pelunasan pokok kartu di TransaksiView sebagai Bunga & biaya dan bukan Pengeluaran/Pemasukan', () => {
    const bank = report('bank', 'bank-desember.pdf', [
      statement([
        row('2026-12-06', -rp(45_000), 'KOPI KEDAI CONTOH', 'payment'),
        row('2026-12-10', -rp(500_000), 'PEMBAYARAN KARTU KREDIT', 'payment'),
        row('2026-12-15', rp(50_000), 'BUNGA TABUNGAN', 'interest'),
        row('2026-12-16', -rp(5_000), 'FEE LAYANAN', 'other'),
      ]),
    ]);
    const rules = emptyRules();
    const events = analyzeEvents([bank], rules).events;
    const ownership = analyzeOwnership(events, rules);
    const options = buildFilterOptions(events, rules, ownership);
    const filters = { month: '2026-12', currency: 'IDR', project: 'semua' };
    const html = renderToStaticMarkup(
      <TransaksiView
        events={events}
        rules={rules}
        ownershipAnalysis={ownership}
        filters={filters}
        filterOptions={options}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    const rowFor = (text: string): string => {
      const marker = html.indexOf(text);
      expect(marker).toBeGreaterThanOrEqual(0);
      const start = html.lastIndexOf('<tr class="tx-row"', marker);
      const end = html.indexOf('</tr>', marker);
      return html.slice(start, end + 5);
    };
    const bunga = rowFor('BUNGA TABUNGAN');
    expect(bunga).toContain('Interest &amp; fees');
    expect(bunga).not.toContain('>Income<');
    expect(bunga).not.toContain('sy-tx-category-btn');
    const bungaRow = rowFor('FEE LAYANAN');
    expect(bungaRow).toContain('Admin fees');
    expect(bungaRow).toContain('sy-tx-category-btn');
    const repayment = rowFor('PEMBAYARAN KARTU KREDIT');
    expect(repayment).toContain('Card principal repayment');
    expect(repayment).not.toContain('sy-tx-quiet-btn');
    expect(rowFor('KOPI KEDAI CONTOH')).toContain('sy-tx-category-btn');
  });
});

describe('Regresi review: deduplikasi dan GoPay other di matching (#10)', () => {
  it('memakai event terdeduplikasi sehingga penggabungan manual GoPay tetap cocok dengan pesanan Gojek', () => {
    const makeGopay = (key: string, fileName: string): AnalysisReport =>
      report(key, fileName, [
        statement(
          [
            row('2026-12-12', -rp(78_500), 'PEMBAYARAN QRIS TOKO CONTOH', 'payment', {
              time: '19:02',
            }),
          ],
          { provider: 'GoPay', variant: 'dompet-digital', account: 'GoPay Saldo' },
        ),
      ]);
    const gopayA = makeGopay('gopay-a', 'gopay-a.pdf');
    const gopayB = makeGopay('gopay-b', 'gopay-b.pdf');
    const gojek = report('gojek', 'riwayat-gojek.pdf', [
      statement(
        [
          {
            date: '2026-12-12',
            time: '19:05',
            description: 'Toko Contoh',
            kind: 'debit',
            entryType: 'payment',
            service: 'GoFood',
            paymentMethod: 'GoPay',
            externalId: 'ORD-1',
            amount: money(-rp(78_500)),
            pages: [2],
          },
        ],
        { provider: 'Gojek', variant: 'riwayat-pesanan', kind: 'estimate' },
      ),
    ]);
    const initial = analyzeEvents([gopayA, gopayB, gojek], emptyRules());
    expect(initial.candidates).toHaveLength(1);
    const rules = {
      ...emptyRules(),
      dedupe: {
        [initial.candidates[0]!.id]: {
          decision: 'merge' as const,
          decidedAt: '2026-12-22T00:00:00.000Z',
        },
      },
    };
    const eventsAnalysis = analyzeEvents([gopayA, gopayB, gojek], rules);
    const matching = analyzeMatching([gopayA, gopayB, gojek], rules, eventsAnalysis.events);
    expect(matching.matchedPairs).toHaveLength(1);
    expect(matching.candidates).toEqual([]);
    expect(matching.estimates).toEqual([]);

    const applied = applyMatchesToEvents(eventsAnalysis.events, matching);
    const gopayEvents = applied.filter((event) => event.provider === 'GoPay');
    expect(gopayEvents).toHaveLength(1);
    expect(gopayEvents[0]?.evidence.length).toBeGreaterThanOrEqual(3);
    expect(gopayEvents[0]?.matchedOrder?.externalId).toBe('ORD-1');
  });

  it('menerima debit GoPay ber-entryType other sebagai pembayaran yang bisa dicocokkan', () => {
    const gopay = report('gopay', 'gopay.pdf', [
      statement(
        [row('2026-12-12', -rp(78_500), 'GOFOOD KEDAI CONTOH', 'other', { time: '19:02' })],
        { provider: 'GoPay', variant: 'dompet-digital', account: 'GoPay Saldo' },
      ),
    ]);
    const gojek = report('gojek', 'gojek.pdf', [
      statement(
        [
          {
            date: '2026-12-12',
            time: '19:05',
            description: 'Kedai Contoh',
            kind: 'debit',
            entryType: 'payment',
            service: 'GoFood',
            paymentMethod: 'GoPay',
            externalId: 'ORD-2',
            amount: money(-rp(78_500)),
            pages: [2],
          },
        ],
        { provider: 'Gojek', variant: 'riwayat-pesanan', kind: 'estimate' },
      ),
    ]);
    const matching = analyzeMatching([gopay, gojek], emptyRules());
    expect(matching.matchedPairs).toHaveLength(1);
    expect(matching.estimates).toEqual([]);
  });
});

describe('Regresi review: ownership #11', () => {
  function reportWith(description: string, extraRows: Row[] = []): AnalysisReport {
    return report('sumber', 'sumber.pdf', [
      statement([row('2026-12-10', -rp(500_000), description, 'transfer'), ...extraRows]),
    ]);
  }

  it('mengenali biaya admin dari deskripsi meskipun entryType transfer/other', () => {
    const reports = [
      reportWith('TRANSFER KE REKENING CONTOH B', [
        row('2026-12-10', -rp(2_500), 'ADMIN TRANSFER', 'transfer'),
        row('2026-12-10', -rp(1_000), 'FEE BULANAN', 'other'),
      ]),
    ];
    const events = analyzeEvents(reports, emptyRules()).events;
    const analysis = analyzeOwnership(events, emptyRules());
    expect(analysis.candidates).toHaveLength(1);
    const candidate = analysis.candidates[0]!;
    expect(candidate.relatedFees).toHaveLength(2);
    for (const fee of candidate.relatedFees) {
      expect(analysis.classifications[fee.id]).toBe('expense');
    }
  });

  it('mengenali nomor rekening angka setelah penanda REK/NO. REK dan tetap menolak nama serupa', () => {
    const certain = (description: string) =>
      analyzeOwnership(analyzeEvents([reportWith(description)], emptyRules()).events, emptyRules())
        .candidates[0]!;
    const plain = certain('TRANSFER KE REK 1234567890 A/N REKENING CONTOH B');
    expect(plain.canRemember).toBe(true);
    expect(plain.destinationExternalId).toBe('REK:1234567890');
    const labeled = certain('TRANSFER KE NO. REK: 9012345678 A/N REKENING CONTOH C');
    expect(labeled.canRemember).toBe(true);
    expect(labeled.destinationExternalId).toBe('REK:9012345678');
    expect(certain('TRANSFER KE REKENING CONTOH B').canRemember).toBe(false);
    expect(certain('TRANSFER KE REK 12345').canRemember).toBe(false);
  });

  it('Ingat rekening tujuan menggantikan keputusan transfer sebelumnya dan menghapus entri lama', () => {
    const reports = [reportWith('TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B')];
    const events = analyzeEvents(reports, emptyRules()).events;
    const candidate = analyzeOwnership(events, emptyRules()).candidates[0]!;
    for (const prior of ['not-internal', 'internal-once'] as const) {
      const withDecision = withTransferDecision(
        emptyRules(),
        candidate.id,
        prior,
        '2026-12-22T06:00:00.000Z',
      );
      expect(withDecision.transferDecisions?.[candidate.id]?.decision).toBe(prior);
      const rules = withRememberedAccount(withDecision, candidate, '2026-12-22T06:01:00.000Z');
      expect(rules.transferDecisions?.[candidate.id]).toBeUndefined();
      const analysis = analyzeOwnership(events, rules);
      expect(analysis.classifications[candidate.id]).toBe('internal-transfer');
      const resolved = analysis.resolved.filter((item) => item.key === candidate.id);
      expect(resolved.map((item) => item.decision)).toEqual(['internal-remembered']);
      expect(analysis.rememberedAccounts[0]?.affectedEventIds).toContain(candidate.id);
    }
  });

  it('memasangkan beberapa transfer bernominal sama secara deterministik 1-to-1', () => {
    const source = report('a', 'a.pdf', [
      statement([
        row('2026-12-10', -rp(100_000), 'TOP UP GOPAY', 'topup'),
        row('2026-12-10', -rp(100_000), 'TOP UP GOPAY', 'topup'),
      ]),
    ]);
    const wallet = report('b', 'b.pdf', [
      statement(
        [
          row('2026-12-10', rp(100_000), 'TOP UP DARI BANK', 'topup'),
          row('2026-12-10', rp(100_000), 'TOP UP DARI BANK', 'topup'),
        ],
        { provider: 'GoPay', variant: 'dompet-digital', account: 'GoPay Saldo' },
      ),
    ]);
    const events = analyzeEvents([source, wallet], emptyRules()).events;
    const analysis = analyzeOwnership(events, emptyRules());
    expect(analysis.pairs).toHaveLength(2);
    expect(analysis.internalTransfers).toHaveLength(4);
    expect(analysis.candidates).toEqual([]);
    for (const event of events) {
      expect(analysis.classifications[event.id]).toBe('internal-transfer');
    }
  });
});

describe('Regresi review: filter Penanda proyek dan Dana bercampur (#13/#14)', () => {
  it('menyamakan total Pengeluaran monthly dan flow untuk filter semua, tag tertentu, dan tanpa penanda', () => {
    const reports = [
      report('des', 'desember.pdf', [
        statement([
          row('2026-12-01', rp(8_000_000), 'GAJI', 'transfer'),
          row('2026-12-02', -rp(45_000), 'KOPI PROYEK A', 'payment'),
          row('2026-12-03', -rp(25_000), 'KOPI PRIBADI', 'payment'),
          row('2026-12-04', -rp(2_500), 'BIAYA ADMIN PROYEK A', 'fee'),
          row('2026-12-05', -rp(10_000), 'BUNGA PINJAMAN', 'interest'),
          row('2026-12-06', -rp(1_000), 'PAJAK BUNGA PROYEK A', 'tax'),
        ]),
      ]),
    ];
    const initialRules = emptyRules();
    const events = analyzeEvents(reports, initialRules).events;
    const byDescription = (description: string) =>
      events.find((event) => event.description === description)!;
    const rules: Rules = {
      ...initialRules,
      projectTags: {
        [byDescription('KOPI PROYEK A').id]: 'Proyek A',
        [byDescription('BIAYA ADMIN PROYEK A').id]: 'Proyek A',
        [byDescription('PAJAK BUNGA PROYEK A').id]: 'Proyek A',
      },
      projectTagNames: ['Proyek A'],
    };
    const ownership = analyzeOwnership(events, rules);
    const expected: Record<string, bigint> = {
      semua: BigInt(rp(45_000) + rp(25_000) + rp(2_500) + rp(10_000) + rp(1_000)),
      'Proyek A': BigInt(rp(45_000) + rp(2_500) + rp(1_000)),
      tanpa: BigInt(rp(25_000) + rp(10_000)),
    };
    for (const project of Object.keys(expected)) {
      const summary = buildMonthly(reports, { events, rules, ownership, project });
      const flow = buildFlow(reports, { events, rules, ownership, project });
      expect(summary.expense.totalMinor, `monthly ${project}`).toBe(expected[project]);
      expect(flow.metrics.expenseMinor, `flow ${project}`).toBe(expected[project]);
    }
  });

  it('hanya menandai mixedFunding pada jalur keluar dari rekening asal yang bercampur', () => {
    const reports = [
      report('bank', 'bank.pdf', [
        statement([
          row('2026-12-01', -rp(100_000), 'TRANSFER KE REK-GOPAY-01 A/N DOMPET CONTOH', 'transfer'),
          row('2026-12-02', -rp(150_000), 'TRANSFER KE REK-GOPAY-01 A/N DOMPET CONTOH', 'transfer'),
        ]),
      ]),
      report('gopay', 'dompet.pdf', [
        statement(
          [
            row('2026-12-01', rp(100_000), 'TOP UP DARI BANK', 'topup'),
            row('2026-12-02', rp(150_000), 'TOP UP DARI BANK', 'topup'),
            row('2026-12-05', -rp(78_500), 'GOFOOD KEDAI CONTOH', 'payment'),
          ],
          { provider: 'GoPay', variant: 'dompet-digital', account: 'Dompet Contoh' },
        ),
      ]),
    ];
    const flow = buildFlow(reports);
    const wallet = flow.nodes.find((node) => node.label === 'Dompet Contoh');
    expect(wallet?.mixedFunding).toBe(true);
    const internal = flow.links.find((link) => link.kind === 'internal-transfer');
    expect(internal?.mixedFunding).toBe(false);
    expect(internal?.fundingContext).toBeUndefined();
    expect(internal?.fundingSummary).toBeUndefined();
    expect(internal?.uncertaintyNote).toBeUndefined();
    const expense = flow.links.find((link) => link.kind === 'expense');
    expect(expense?.mixedFunding).toBe(true);
    expect(expense?.fundingContext).toHaveLength(2);
    expect(expense?.fundingSummary).toContain('Context:');
  });
});

describe('Regresi review: standar dan polish', () => {
  function ringkasanData(project = 'Proyek A') {
    const reports = [
      report('des', 'desember.pdf', [
        statement([
          row('2026-12-01', rp(8_000_000), 'GAJI', 'transfer'),
          row('2026-12-02', -rp(45_000), 'KOPI PROYEK A', 'payment'),
        ]),
      ]),
    ];
    const base = emptyRules();
    const events = analyzeEvents(reports, base).events;
    const tagged = events.find((event) => event.description === 'KOPI PROYEK A')!;
    const rules: Rules = {
      ...base,
      projectTags: { [tagged.id]: 'Proyek A' },
      projectTagNames: ['Proyek A'],
    };
    const ownership = analyzeOwnership(events, rules);
    const options = buildFilterOptions(events, rules, ownership);
    const filters = { month: '2026-12', currency: 'IDR', project };
    const summary = buildMonthly(reports, { events, rules, ownership, project });
    return { summary, filters, options };
  }

  it('HomeView memakai label filter Inggris, status memuat, dan empty state tanpa kalimat rusak', () => {
    const data = ringkasanData();
    const html = renderToStaticMarkup(
      <HomeView
        hasReports
        summary={data.summary}
        filters={data.filters}
        filterOptions={data.options}
        storageStatus="ready"
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('Project tag: Proyek A');
    expect(html).toContain('class="hp-toolbar"');
    expect(html).not.toContain('Cash flow covers all transactions');
    expect(html).not.toContain('sy-filter-note');
    expect(html).toContain('Clear project filter');
    expect(html).toContain('Rp8,000,000.00');

    const loading = renderToStaticMarkup(
      <HomeView
        hasReports={false}
        summary={data.summary}
        filters={data.filters}
        filterOptions={data.options}
        storageStatus="loading"
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(loading).toContain('Loading saved reports...');
    expect(loading).not.toContain('No reports yet');

    const emptyMonth = renderToStaticMarkup(
      <HomeView
        hasReports
        summary={{ ...data.summary, month: '', hasMonthCurrencyData: false }}
        filters={{ month: null, currency: 'IDR', project: 'semua' }}
        filterOptions={{ months: [], currencies: ['IDR'], projectTags: [] }}
        storageStatus="ready"
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(emptyMonth).not.toContain('in .');
    expect(emptyMonth).toContain('No transactions for this selection');
    expect(emptyMonth).toContain('There are no IDR transactions in No period.');
  });

  it('dropdown Penanda proyek hanya memuat tag yang sedang dipakai transaksi', () => {
    const reports = [
      report('des', 'desember.pdf', [
        statement([row('2026-12-02', -rp(45_000), 'KOPI PROYEK A', 'payment')]),
      ]),
    ];
    const base = emptyRules();
    const events = analyzeEvents(reports, base).events;
    const rules: Rules = {
      ...base,
      projectTags: { [events[0]!.id]: 'Dipakai' },
      projectTagNames: ['Dipakai', 'Tidak Dipakai'],
    };
    const ownership = analyzeOwnership(events, rules);
    const options = buildFilterOptions(events, rules, ownership);
    expect(options.projectTags).toEqual(['Dipakai']);
  });

  it('StoredRulesPanel tidak menghitung koreksi khusus yatim', () => {
    const reports = [
      report('des', 'desember.pdf', [
        statement([row('2026-12-02', -rp(45_000), 'KOPI PROYEK A', 'payment')]),
      ]),
    ];
    const base = emptyRules();
    const events = analyzeEvents(reports, base).events;
    const rules: Rules = {
      ...base,
      categoryCorrections: {
        [events[0]!.id]: 'hiburan',
        'event-yatim': 'lainnya',
      },
    };
    const ownership = analyzeOwnership(events, rules);
    const html = renderToStaticMarkup(
      <StoredRulesPanel rules={rules} ownershipAnalysis={ownership} canonicalEvents={events} />,
    );
    expect(html).toContain('1 transaction correction');
    expect(html).not.toContain('2 transaction corrections');
  });

  it('TransaksiView menyediakan atribut label kartu untuk layout ponsel di <=820px', () => {
    const reports = [
      report('des', 'desember.pdf', [
        statement([row('2026-12-02', -rp(45_000), 'KOPI PROYEK A', 'payment')]),
      ]),
    ];
    const base = emptyRules();
    const events = analyzeEvents(reports, base).events;
    const ownership = analyzeOwnership(events, base);
    const options = buildFilterOptions(events, base, ownership);
    const html = renderToStaticMarkup(
      <TransaksiView
        events={events}
        rules={base}
        ownershipAnalysis={ownership}
        filters={{ month: '2026-12', currency: 'IDR', project: 'semua' }}
        filterOptions={options}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    for (const label of ['Date', 'Description', 'Category', 'Project tag', 'Amount']) {
      expect(html).toContain(`data-label="${label}"`);
    }
    expect(html).not.toContain('data-label="Evidence"');
    const css = readFileSync(new URL('../src/ui/sinyal.css', import.meta.url), 'utf8');
    expect(css).toMatch(
      /@media \(max-width: 820px\)\s*\{[\s\S]*?\.sy-tx-table tr\.tx-row[\s\S]*?display:\s*grid/,
    );
  });

  it('mendisambiguasi label rekening identik dari penyedia berbeda dengan nama penyedia', () => {
    const reports = [
      report('bank-a', 'bank-a.pdf', [
        statement([row('2026-12-01', rp(1_000_000), 'GAJI', 'transfer')], {
          provider: 'Bank Contoh',
          account: 'Tabungan',
        }),
      ]),
      report('bank-b', 'bank-b.pdf', [
        statement([row('2026-12-02', -rp(45_000), 'KOPI', 'payment')], {
          provider: 'Bank Lain',
          account: 'Tabungan',
        }),
      ]),
    ];
    const summary = buildMonthly(reports);
    expect(summary.cashFlow.accounts.map((account) => account.label).sort()).toEqual(
      ['Tabungan · Bank Contoh', 'Tabungan · Bank Lain'].sort(),
    );
    const flow = buildFlow(reports);
    expect(
      flow.nodes
        .filter((node) => node.kind === 'account')
        .map((node) => node.label)
        .sort(),
    ).toEqual(['Tabungan · Bank Contoh', 'Tabungan · Bank Lain'].sort());
  });

  it('navigasi shell Sinyal tetap konsisten setelah perbaikan', () => {
    const html = renderToStaticMarkup(
      <SinyalShell
        view="transaksi"
        title="Transactions"
        headingId="transaksi-heading"
        pendingReview={0}
      >
        <p>Content</p>
      </SinyalShell>,
    );
    expect(html).toContain('Home');
    expect(html).toContain('Cashflow');
    expect(html).toContain('Transactions');
    expect(html).not.toContain('<span>Reports</span>');
    expect(html).not.toContain('Reviews');
    expect(html).not.toContain('sy-inbox-btn');
  });
});
