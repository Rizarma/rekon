import { readFileSync } from 'node:fs';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { analyzeEvents, type AnalysisReport } from '../src/analysis/events';
import { analyzeOwnership } from '../src/analysis/ownership';
import { analyzeMonthly, type MonthlySummaryVM } from '../src/analysis/monthly';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';
import { buildFilterOptions, normalizeFilters, type FilterState } from '../src/ui/filters';
import { HomeView } from '../src/views/HomeView';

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
  fileName: string,
  statements: Statement[],
  warnings: ImportResult['warnings'] = [],
): AnalysisReport {
  const result: ImportResult = {
    fileName,
    status: warnings.length > 0 ? 'warning' : 'ok',
    statements,
    warnings,
    pageCount: 2,
    fingerprint: key.padEnd(64, '4').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function twoMonthReports(): AnalysisReport[] {
  return [
    report('bank-nov', 'bank-november.pdf', [
      statement(
        [
          row('2026-11-01', rp(5_000_000), 'GAJI NOVEMBER', 'transfer'),
          row('2026-11-06', -rp(30_000), 'KOPI NOVEMBER', 'payment'),
        ],
        { account: 'Rekening Utama', period: { months: ['2026-11'], raw: 'NOVEMBER 2026' } },
      ),
    ]),
    report('bank-nov-b', 'bank-november-b.pdf', [
      statement([], {
        account: 'Rekening Kedua',
        period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
      }),
    ]),
    report('bank-dec', 'bank-desember.pdf', [
      statement(
        [
          row('2026-12-01', rp(8_000_000), 'GAJI DESEMBER', 'transfer'),
          row('2026-12-02', rp(50_000), 'BUNGA TABUNGAN', 'interest'),
          row('2026-12-04', -rp(2_500), 'BIAYA ADMINISTRASI', 'fee'),
          row('2026-12-06', -rp(45_000), 'KOPI KEDAI SINTETIS', 'payment'),
          row('2026-12-07', -rp(25_000), 'BELANJA TOKO SINTETIS', 'payment'),
          row(
            '2026-12-10',
            -rp(500_000),
            'TRANSFER KE REK-CONTOH-02 A/N REKENING KEDUA',
            'transfer',
          ),
          row('2026-12-12', -rp(200_000), 'TARIK TUNAI ATM', 'other'),
        ],
        { account: 'Rekening Utama', period: { months: ['2026-12'], raw: 'DESEMBER 2026' } },
      ),
    ]),
    report('bank-dec-b', 'bank-desember-b.pdf', [
      statement(
        [row('2026-12-10', rp(500_000), 'TRANSFER MASUK DARI REKENING UTAMA', 'transfer')],
        { account: 'Rekening Kedua', period: { months: ['2026-12'], raw: 'DESEMBER 2026' } },
      ),
    ]),
  ];
}

function cardReports(): AnalysisReport[] {
  return [
    report('kartu-okt', 'kartu-oktober.pdf', [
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
    report('bank-nov', 'bank-november.pdf', [
      statement([row('2026-11-10', -rp(500_000), 'PEMBAYARAN KARTU KREDIT', 'repayment')], {
        period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
      }),
    ]),
  ];
}

interface HomeData {
  summary: MonthlySummaryVM;
  filters: FilterState;
  options: ReturnType<typeof buildFilterOptions>;
  reports: AnalysisReport[];
  rules: Rules;
}

function buildHomeData(
  reports: AnalysisReport[],
  filterOverrides: Partial<FilterState> = {},
  rules: Rules = emptyRules(),
): HomeData {
  const events = analyzeEvents(reports, rules).events;
  const ownership = analyzeOwnership(events, rules);
  const options = buildFilterOptions(events, rules, ownership);
  const filters = normalizeFilters(
    { month: null, currency: 'IDR', project: 'semua', ...filterOverrides },
    options,
  );
  const summary = analyzeMonthly({
    events,
    rules,
    ownership,
    reports,
    month: filters.month ?? '',
    currency: filters.currency,
    project: filters.project,
  });
  return { summary, filters, options, reports, rules };
}

function renderHome(
  data: HomeData,
  overrides: Partial<Parameters<typeof HomeView>[0]> = {},
): string {
  return renderToStaticMarkup(
    <HomeView
      hasReports
      summary={data.summary}
      filters={data.filters}
      filterOptions={data.options}
      onFiltersChange={() => undefined}
      onClearProjectFilter={() => undefined}
      {...overrides}
    />,
  );
}

function usdReport(): AnalysisReport {
  return report('usd-des', 'usd-desember.pdf', [
    statement(
      [
        row('2026-12-10', -125_000, 'KOPI USD SINTETIS', 'payment', {
          amount: money(-125_000, 'USD'),
        }),
      ],
      {
        currency: 'USD',
        account: 'Dolar Baru',
        period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
      },
    ),
  ]);
}

function reportsWithUsd(): AnalysisReport[] {
  return [...twoMonthReports(), usdReport()];
}

function projectRules(reports: AnalysisReport[]): Rules {
  const events = analyzeEvents(reports, emptyRules()).events;
  const kopi = events.find(
    (event) => event.description === 'KOPI KEDAI SINTETIS' && event.date === '2026-12-06',
  );
  expect(kopi).toBeDefined();
  return {
    ...emptyRules(),
    projectTags: { [kopi!.id]: 'Proyek A' },
    projectTagNames: ['Proyek A'],
  };
}

describe('Home Sinyal v2 #18: ringkasan arus kas dan pengeluaran bulanan', () => {
  it('default ke bulan terbaru dan menampilkan Net cash flow, Cash in, Cash out, Spending, serta kategori', () => {
    const data = buildHomeData(twoMonthReports());
    expect(data.filters.month).toBe('2026-12');
    expect(data.summary.income.totalMinor).toBe(BigInt(rp(8_000_000)));
    const html = renderHome(data, { internalTransferMinor: BigInt(rp(500_000)) });

    expect(html).toContain('Monthly overview');
    expect(html).toContain('Net cash flow');
    expect(html).toContain('December 2026');
    expect(html).toContain('+Rp7,777,500.00');
    expect(html).toContain('Cash in');
    expect(html).toContain('Rp8,050,000.00');
    expect(html).toContain('Cash out');
    expect(html).toContain('Rp272,500.00');
    expect(html).toContain('Spending');
    expect(html).toContain('Rp72,500.00');
    expect(html).toContain('Food &amp; dining');
    expect(html).toContain('Rp45,000.00');
    expect(html).toContain('Everyday shopping');
    expect(html).toContain('Rp25,000.00');
    expect(html).toContain('Report period');
    expect(html).toContain('for="home-period"');
    expect(html).toContain('id="home-period"');
    expect(html).toContain('>December 2026</option>');
    expect(html).toContain('>November 2026</option>');

    // Topbar tidak lagi memuat pemilih bulan; navigasi bulan ada di toolbar Home.
    const header = html.slice(html.indexOf('<header class="sy-top">'), html.indexOf('</header>'));
    expect(header).not.toContain('home-period');
    expect(header).not.toContain('Report period');
    expect(header).not.toContain('Local only');
    expect(header).not.toContain('sy-local-pill');
    expect(html).not.toContain('Local data only');
    expect(html).not.toContain('hp-foot');
    expect(html).not.toContain('Based on');
    expect(html).not.toContain('sy-foot');
    const toolbar = html.slice(
      html.indexOf('class="hp-toolbar"'),
      html.indexOf('class="hp-split"'),
    );
    expect(toolbar).toContain('aria-label="Report period navigation"');
    expect(toolbar).toContain('id="home-period"');
    expect(toolbar).not.toContain('hp-toolbar__period');
    expect(toolbar).not.toContain('· IDR');
    expect(toolbar).toContain('aria-label="Previous month: November 2026"');
    expect(toolbar).not.toContain('aria-label="Previous month: November 2026" disabled');
    expect(toolbar).toContain('aria-label="Next month" disabled=""');
  });

  it('mengganti bulan mengubah label periode dan seluruh angka utama bersama', () => {
    const reports = twoMonthReports();
    const december = renderHome(buildHomeData(reports, { month: '2026-12' }), {
      internalTransferMinor: BigInt(rp(500_000)),
    });
    const november = renderHome(buildHomeData(reports, { month: '2026-11' }), {
      internalTransferMinor: 0n,
    });

    expect(december).toContain('December 2026');
    expect(december).toContain('+Rp7,777,500.00');
    expect(december).toContain('aria-label="Next month" disabled=""');
    expect(december).toContain('aria-label="Previous month: November 2026"');
    expect(december).not.toContain('aria-label="Previous month: November 2026" disabled');
    expect(november).toContain('November 2026');
    expect(november).not.toContain('+Rp7,777,500.00');
    expect(november).toContain('+Rp4,970,000.00');
    expect(november).toContain('Rp5,000,000.00');
    expect(november).toContain('Rp30,000.00');
    expect(november).toContain('Rp30,000.00');
    expect(november).toContain('Food &amp; dining');
    expect(november).toContain('aria-label="Previous month" disabled=""');
    expect(november).toContain('aria-label="Next month: December 2026"');
    expect(november).not.toContain('aria-label="Next month: December 2026" disabled');
  });

  it('menghitung pembelian kartu Oktober sebagai Spending dan pelunasan November sebagai Cash out', () => {
    const reports = cardReports();
    const october = renderHome(buildHomeData(reports, { month: '2026-10' }));
    expect(october).toContain('October 2026');
    expect(october).toContain('Rp500,000.00');
    expect(october).toContain('Food &amp; dining');
    expect(october).toMatch(/Cash out<\/dt><dd[^>]*>Rp0\.00<\/dd>/);
    expect(october).toContain('No cash flow');
    expect(october).toContain('0 tx in Oct');

    const november = renderHome(buildHomeData(reports, { month: '2026-11' }));
    expect(november).toContain('November 2026');
    expect(november).toContain('-Rp500,000.00');
    expect(november).toMatch(/Cash out<\/dt><dd[^>]*>Rp500,000\.00<\/dd>/);
    expect(november).toMatch(/<span>Card principal<\/span><strong>Rp500,000\.00<\/strong>/);
    expect(november).toContain('Rp500,000.00');
    expect(november).toContain('No cash in');
    expect(november).toContain('No categorized Spending this month.');
  });

  it('mengeluarkan Transfer internal dari Cash in/Cash out dan menampilkannya di Outside spending', () => {
    const data = buildHomeData(twoMonthReports());
    const html = renderHome(data, { internalTransferMinor: BigInt(rp(500_000)) });

    expect(html).toContain('Outside spending');
    expect(html).toContain('Internal transfer');
    expect(html).toContain('Rp500,000.00');
    expect(html).toMatch(/Cash out<\/dt><dd[^>]*>Rp272,500\.00<\/dd>/);
    expect(html).toMatch(/Cash in<\/dt><dd[^>]*>Rp8,050,000\.00<\/dd>/);
    expect(html).not.toContain('Cash flow covers all transactions');
    expect(html).not.toContain('Internal transfers are excluded from Cash in and Cash out');
    expect(html).toContain('internal transfers are excluded from cash flow');
  });

  it('memakai label Inggris, tautan ke laporan/transaksi/keputusan, dan CSS tanpa gradient', () => {
    const data = buildHomeData(twoMonthReports());
    const html = renderHome(data, { internalTransferMinor: BigInt(rp(500_000)) });

    for (const label of [
      'Home',
      'Cashflow',
      'Transactions',
      'Net cash flow',
      'Cash in',
      'Cash out',
      'Daily cash flow',
      'Value (In / Out)',
      'Tx count',
      'Spending',
      'Spending breakdown',
      'Needs attention',
      'Untracked funds',
      'By account',
      'Click for in/out',
      'Outside spending',
      'Internal transfers',
      'Card principal',
      'Interest &amp; fees',
      'View day',
      'View interest &amp; fees',
    ]) {
      expect(html, `Home harus memuat ${label}`).toContain(label);
    }
    for (const oldLabel of [
      'Pengeluaran',
      'Pemasukan',
      'Ringkasan bulanan',
      'Dana belum terlacak',
      'Where your money went',
      'Not spending, still tracked',
      'Cash in includes',
      'Cash flow by account',
      'Savings rate',
    ]) {
      expect(html).not.toContain(oldLabel);
    }
    expect(html.match(/class="hp-flow__badge home-savings-rate"/g)?.length).toBe(1);
    expect(html).toContain('97% saved');
    expect(html).toMatch(
      /<dl class="hp-eq">[\s\S]*Cash in[\s\S]*Cash out[\s\S]*Spending[\s\S]*<\/dl>/,
    );
    expect(html).not.toContain('sy-health');
    expect(html).not.toContain('monthly target');
    expect(html).toContain('href="./"');
    expect(html).toContain('href="cashflow"');
    expect(html).toContain('href="transactions"');
    expect(html).not.toContain('href="transactions?mode=sources"');
    expect(html).not.toContain('href="reports"');
    expect(html).toContain('<span>Transactions</span>');
    expect(html).not.toContain('<span>Reports</span>');
    expect(html).not.toContain('href="reviews"');
    expect(html).not.toContain('sy-inbox-btn');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Primary navigation"');

    const css = readFileSync(new URL('../src/ui/sinyal.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/(?:linear|radial|conic)-gradient\(/i);
    expect(css).toContain('@media (hover: hover)');
    expect(css).toContain('@media (max-width: 820px)');
    expect(css).toMatch(/\.rk--sinyal a\.sy-btn--primary\s*\{[^}]*color:\s*var\(--sy-accent-ink\)/);
    expect(css).toMatch(/\.sy-empty-state \.sy-btn--primary\s*\{[^}]*min-height:\s*40px/);
  });
});

describe('Home Sinyal v2 #19: filter mata uang, proyek, dan tiga empty state', () => {
  it('memilih mata uang mengubah cash flow, Spending, dan kategori bersama', () => {
    const reports = reportsWithUsd();
    const data = buildHomeData(reports, { currency: 'USD' });
    expect(data.filters.currency).toBe('USD');
    const html = renderHome(data);

    expect(html).toContain('<option value="USD" selected="">USD</option>');
    expect(html).toContain('<option value="IDR">IDR</option>');
    expect(html).toContain('December 2026');
    expect(html).toContain('USD 1,250.00');
    expect(html).toContain('-USD 1,250.00');
    expect(html).toContain('Food &amp; dining');
    expect(html).toMatch(/Cash in<\/dt><dd[^>]*>USD 0\.00<\/dd>/);
    expect(html).toMatch(/Cash out<\/dt><dd[^>]*>USD 1,250\.00<\/dd>/);
    expect(html).toContain('class="hp-yaxis__bottom">−USD 1k</span>');
    expect(html).not.toContain('Rp');
  });

  it('filter proyek menyaring Spending dan kategori tanpa mengubah cash flow bulan/mata uang', () => {
    const reports = reportsWithUsd();
    const rules = projectRules(reports);
    const all = buildHomeData(reports, { project: 'semua' }, rules);
    const filtered = buildHomeData(reports, { project: 'Proyek A' }, rules);

    expect(filtered.summary.expense.totalMinor).toBe(BigInt(rp(45_000)));
    expect(filtered.summary.cashFlow.combined).toEqual(all.summary.cashFlow.combined);
    expect(all.summary.expense.totalMinor).toBe(BigInt(rp(72_500)));
    const html = renderHome(filtered);

    expect(html).toContain('Project tag: Proyek A');
    expect(html).toMatch(/data-metric="spending"[^>]*>Rp45,000\.00</);
    const spendingStart = html.indexOf('id="home-spending-title"');
    const spendingCard = html.slice(spendingStart, html.indexOf('</article>', spendingStart));
    expect(spendingCard).toContain('Rp45,000.00');
    expect(spendingCard).not.toContain('Rp25,000.00');
    expect(spendingCard).toContain('1 transaction');
    expect(html).toContain('Rp8,050,000.00');
    expect(html).toContain('Rp272,500.00');
    expect(html).toContain('Clear project filter');
    // Cash flow and daily chart stay month-wide; the project tag filters Spending only.
    expect(html).toContain('+Rp7,777,500.00');
    expect(html).toMatch(/data-day="7"[^>]*aria-label="[^"]*Cash out Rp25,000\.00/);
  });

  it('menempatkan dropdown Currency dan Project tag di luar card tanpa catatan filter', () => {
    const reports = reportsWithUsd();
    const rules = projectRules(reports);
    const html = renderHome(buildHomeData(reports, { project: 'Proyek A' }, rules));

    expect(html).toContain('class="hp-toolbar"');
    expect(html.indexOf('class="hp-toolbar"')).toBeLessThan(html.indexOf('class="hp-split"'));
    expect(html).not.toContain('class="sy-filterbar"');
    expect(html).not.toContain('sy-filter-note');
    expect(html).not.toContain('Cash flow covers all transactions');
    expect(html).not.toContain('Project tag filters Spending only');
    expect(html).toContain('id="home-currency"');
    expect(html).toContain('id="home-project"');
    expect(html).toContain('aria-label="Currency"');
    expect(html).toContain('aria-label="Project tag"');
    expect(html).toContain('Clear project filter');
  });

  it('membedakan belum ada laporan dan menawarkan aksi menambah laporan', () => {
    const data = buildHomeData(twoMonthReports());
    const html = renderToStaticMarkup(
      <HomeView
        hasReports={false}
        summary={data.summary}
        filters={data.filters}
        filterOptions={data.options}
        storageStatus="ready"
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('data-empty-state="no-reports"');
    expect(html).toContain('Add a report to see your monthly overview');
    expect(html).not.toContain('No reports yet');
    expect(html).toContain('Add a report');
    expect(html).toContain('href="transactions?mode=sources"');
    expect(html).not.toContain('Home filters');
    expect(html).not.toContain('No transactions for this selection');
    expect(html).not.toContain('No Spending for project tag');
  });

  it('membedakan bulan/mata uang tanpa transaksi dan menawarkan ganti bulan atau mata uang', () => {
    const reports = reportsWithUsd();
    const rules = emptyRules();
    const data = buildHomeData(reports, { currency: 'USD' });
    const events = analyzeEvents(reports, rules).events;
    const ownership = analyzeOwnership(events, rules);
    const emptySummary = analyzeMonthly({
      events,
      rules,
      ownership,
      reports,
      month: '2026-09',
      currency: 'USD',
      project: 'semua',
    });
    const html = renderToStaticMarkup(
      <HomeView
        hasReports
        summary={emptySummary}
        filters={{ month: '2026-09', currency: 'USD', project: 'semua' }}
        filterOptions={{ ...data.options, months: [...data.options.months, '2026-09'].sort() }}
        storageStatus="ready"
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('data-empty-state="no-transactions"');
    expect(html).toContain('No transactions for this selection');
    expect(html).toContain('There are no USD transactions in September 2026.');
    expect(html).toContain('Change month');
    expect(html).toContain('Change currency');
    expect(html).not.toContain('No reports yet');
    expect(html).not.toContain('No Spending for project tag');
    expect(html).not.toContain('home-net-value');
  });

  it('membedakan proyek tanpa Spending dan menawarkan hapus filter proyek', () => {
    const reports = reportsWithUsd();
    const rules = projectRules(reports);
    const base = buildHomeData(reports, {}, rules);
    const events = analyzeEvents(reports, rules).events;
    const ownership = analyzeOwnership(events, rules);
    const emptySummary = analyzeMonthly({
      events,
      rules,
      ownership,
      reports,
      month: '2026-12',
      currency: 'IDR',
      project: 'Proyek Kosong',
    });
    const html = renderToStaticMarkup(
      <HomeView
        hasReports
        summary={emptySummary}
        filters={{ ...base.filters, project: 'Proyek Kosong' }}
        filterOptions={{ ...base.options, projectTags: ['Proyek A', 'Proyek Kosong'] }}
        storageStatus="ready"
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('data-empty-state="no-project-spending"');
    expect(html).toContain(
      'No Spending for project tag &quot;Proyek Kosong&quot; in December 2026.',
    );
    expect(html).toContain('Clear project filter');
    expect(html).toContain('Rp8,050,000.00');
    expect(html).toContain('Rp272,500.00');
    expect(html).not.toContain('Food &amp; dining');
    expect(html).not.toContain('No reports yet');
    expect(html).not.toContain('No transactions for this selection');
  });
});

describe('Home Sinyal v2 #20: hasil sementara dan tautan rincian', () => {
  it('tidak menampilkan pemberitahuan sementara saat analisis tidak menandai alasan', () => {
    const data = buildHomeData(twoMonthReports());
    expect(data.summary.provisionalReasons).toEqual([]);
    const html = renderHome(data, { internalTransferMinor: BigInt(rp(500_000)) });
    expect(html).not.toContain('data-provisional');
    expect(html).not.toContain('Provisional totals');
    expect(html).not.toContain('sy-provisional__details');
    expect(html).not.toContain('Some figures may still change');
    expect(html).toContain('+Rp7,777,500.00');
  });

  it('merender alasan sementara sebagai chip ringkas di baris filter yang bisa dibuka', () => {
    const base = buildHomeData(twoMonthReports());
    const summary: MonthlySummaryVM = {
      ...base.summary,
      provisionalReasons: [
        { kind: 'coverage-gap', message: 'x', action: 'tambah-laporan' },
        {
          kind: 'billing-cutoff',
          message: 'x',
          action: 'lihat-laporan',
          reportFiles: ['kartu-contoh.pdf'],
        },
        { kind: 'pending-transfers', message: '2 transfer', action: 'buka-tinjauan' },
      ],
    };
    const html = renderHome({ ...base, summary });

    expect(html).toMatch(
      /<div class="hp-toolbar"[^>]*>[\s\S]*<section class="sy-provisional" data-provisional="true"[\s\S]*<\/section><\/div>/,
    );
    expect(html).toContain('<details class="sy-provisional__details">');
    expect(html).toContain('<summary class="sy-provisional__summary">');
    expect(html).toContain('class="sy-provisional__count">3</span>');
    expect(html).toContain('<span class="sr-only">reasons</span>');
    expect(html).toContain('class="sy-provisional__chevron"');
    expect(html).toContain('class="sy-provisional__panel"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Provisional totals details"');
    expect(html).toContain('Some figures may still change');
    expect(html).toContain('Affected files: kartu-contoh.pdf');
    expect(html).toContain('Add a report');
    expect(html).toContain('View source reports');
    expect(html).toContain('Open decisions');
    expect(html).toContain('href="transactions?mode=decisions"');

    const css = readFileSync(new URL('../src/ui/sinyal.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.rk--sinyal \.sy-provisional \{[\s\S]*?margin-left: auto;/);
    expect(css).toMatch(
      /\.rk--sinyal \.sy-provisional__panel \{[\s\S]*?position: absolute;[\s\S]*?top: calc\(100% \+ 8px\);/,
    );
    expect(css).toMatch(
      /\.rk--sinyal \.sy-provisional__details\[open\] \.sy-provisional__chevron \{[\s\S]*?rotate\(180deg\)/,
    );
  });

  it('menampilkan alasan analisis bulanan dalam bahasa Inggris dengan aksi sesuai konteks', () => {
    const reports = twoMonthReports();
    const rules = emptyRules();
    const events = analyzeEvents(reports, rules).events;
    const ownership = analyzeOwnership(events, rules);
    const september = analyzeMonthly({
      events,
      rules,
      ownership,
      reports,
      month: '2026-09',
      currency: 'IDR',
      project: 'semua',
    });
    expect(september.provisionalReasons).toEqual([
      expect.objectContaining({ kind: 'coverage-gap', action: 'tambah-laporan' }),
    ]);
    const emptyHtml = renderToStaticMarkup(
      <HomeView
        hasReports
        summary={september}
        filters={{ month: '2026-09', currency: 'IDR', project: 'semua' }}
        filterOptions={{
          months: ['2026-09', '2026-11', '2026-12'],
          currencies: ['IDR'],
          projectTags: [],
        }}
        storageStatus="ready"
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(emptyHtml).toContain('data-provisional="true"');
    expect(emptyHtml).toContain('Provisional totals');
    expect(emptyHtml).toContain('Some figures may still change');
    expect(emptyHtml).toContain('Some days in this period have no statement data yet.');
    expect(emptyHtml).toContain('Add a report');
    expect(emptyHtml).not.toContain('View source reports');
    expect(emptyHtml).not.toContain('Open decisions');

    const cardReportsData = cardReports();
    const cardEvents = analyzeEvents(cardReportsData, emptyRules()).events;
    const cardOwnership = analyzeOwnership(cardEvents, emptyRules());
    const october = analyzeMonthly({
      events: cardEvents,
      rules: emptyRules(),
      ownership: cardOwnership,
      reports: cardReportsData,
      month: '2026-10',
      currency: 'IDR',
      project: 'semua',
    });
    expect(october.provisionalReasons.map((reason) => reason.kind)).toEqual(
      expect.arrayContaining(['coverage-gap', 'billing-cutoff']),
    );
    expect(october.provisionalReasons.every((reason) => reason.action === 'lihat-laporan')).toBe(
      true,
    );
    const octoberHtml = renderToStaticMarkup(
      <HomeView
        hasReports
        summary={october}
        filters={{ month: '2026-10', currency: 'IDR', project: 'semua' }}
        filterOptions={{ months: ['2026-10', '2026-11'], currencies: ['IDR'], projectTags: [] }}
        storageStatus="ready"
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(octoberHtml).toContain('data-provisional="true"');
    expect(octoberHtml).toContain(
      'This card statement only covers transactions up to its statement date.',
    );
    expect(octoberHtml).toContain('Affected files:');
    expect(octoberHtml).toContain('kartu-oktober.pdf');
    expect(octoberHtml).toContain('View source reports');
    expect(octoberHtml).toContain('href="transactions?mode=sources"');
    const octoberProvisional = octoberHtml.slice(
      octoberHtml.indexOf('data-provisional'),
      octoberHtml.indexOf('</section>', octoberHtml.indexOf('data-provisional')),
    );
    expect(octoberProvisional).not.toContain('Add a report');
    expect(octoberProvisional).not.toContain('Open decisions');
  });

  it('menerjemahkan semua jenis alasan dan menampilkan aksi tinjauan untuk keputusan tertunda', () => {
    const reports = twoMonthReports();
    const base = buildHomeData(reports);
    const summary: MonthlySummaryVM = {
      ...base.summary,
      coverage: {
        ...base.summary.coverage,
        pendingReviewCount: 3,
        pendingDuplicateCount: 2,
        pendingMatchCount: 1,
        pendingTransferCount: 2,
      },
      provisionalReasons: [
        { kind: 'coverage-gap', message: 'x', action: 'tambah-laporan' },
        {
          kind: 'balance-mismatch',
          message: 'x',
          action: 'lihat-laporan',
          reportFiles: ['contoh-selisih.pdf'],
        },
        { kind: 'billing-cutoff', message: 'x', action: 'lihat-laporan' },
        { kind: 'repayment-without-details', message: 'x', action: 'lihat-laporan' },
        { kind: 'pending-duplicates', message: '2 kandidat', action: 'buka-tinjauan' },
        { kind: 'pending-matches', message: '1 pasangan', action: 'buka-tinjauan' },
        { kind: 'pending-transfers', message: '2 transfer', action: 'buka-tinjauan' },
      ],
    };
    const html = renderHome({ ...base, summary });
    for (const text of [
      'Provisional totals',
      'Some figures may still change',
      'Some days in this period have no statement data yet.',
      'A statement&#x27;s opening balance, inflows, and outflows don&#x27;t match its closing balance.',
      'This card statement only covers transactions up to its statement date.',
      'A card repayment is recorded in Cash out, but the card purchase details aren&#x27;t available yet',
      '2 possible duplicates still need review. Each is counted separately for now.',
      '1 GoPay-Gojek match still needs review.',
      '2 outgoing transfers are still unmarked; open Needs decision to classify them.',
      'Affected files: contoh-selisih.pdf',
      'Add a report',
      'View source reports',
      'Open decisions',
      'href="transactions?mode=decisions"',
      'href="transactions?mode=sources"',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('aria-label="Transactions, 3 pending decisions"');
    expect(html).toContain('class="sy-nav-badge" aria-hidden="true">3</span>');
    expect(html).not.toContain('href="reviews"');
    expect(html).not.toContain('Hasil sementara');
    expect(html).not.toContain('Pelunasan kartu tercatat');
    expect(html).not.toContain('kandidat duplikat');
  });

  it('mengaitkan transfer keluar yang belum ditandai dengan tautan ke Needs decision', () => {
    const reports = [
      report('bank-des', 'bank-desember.pdf', [
        statement([row('2026-12-10', -rp(100_000), 'TRANSFER KE REK-CONTOH-99', 'transfer')]),
      ]),
    ];
    const data = buildHomeData(reports);
    expect(data.summary.provisionalReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'pending-transfers', action: 'buka-tinjauan' }),
      ]),
    );
    const html = renderHome(data);
    expect(html).toContain('data-provisional="true"');
    expect(html).toContain(
      '1 outgoing transfer is still unmarked; open Needs decision to classify it.',
    );
    expect(html).toContain('Open decisions');
    expect(html).toContain('href="transactions?mode=decisions"');
    expect(html).not.toContain('href="reviews"');
  });

  it('menyediakan tautan transaksi dengan konteks yang didukung Rekon', () => {
    const data = buildHomeData(twoMonthReports());
    const html = renderHome(data, { internalTransferMinor: BigInt(rp(500_000)) });
    for (const label of [
      'View day',
      'View interest &amp; fees',
      'Untracked funds',
      'Internal transfers',
      'Card principal',
    ]) {
      expect(html).toContain(label);
    }
    expect(
      html.match(/class="hp-(?:action|attention|kv__row)[^"]*" href="transactions"/g)?.length,
    ).toBe(6);
    // Footer cakupan laporan sudah dihapus dari Home.
    expect(html).not.toContain('hp-foot');
    expect(html).not.toContain('Based on');
    expect(html).not.toContain('transactions?mode=sources');
    expect(html).not.toContain('View reports');
    expect(html).not.toContain('items need');
    expect(html).not.toContain('Nothing needs your review');
  });
});

describe('Home Sinyal v2 #21: grafik kalender arus kas harian', () => {
  it('merender 31 hari Desember dengan tanggal dan nama hari, penanda akhir pekan, serta tick sumbu-Y', () => {
    const data = buildHomeData(twoMonthReports());
    const html = renderHome(data, { internalTransferMinor: BigInt(rp(500_000)) });

    expect(html).toContain('aria-label="Daily cash flow calendar chart"');
    expect(html.match(/class="hp-day"/g)?.length).toBe(31);
    expect(html).toMatch(
      /data-day="1" data-weekend="false" data-we-pos="none" data-selected="true"[^>]*aria-label="Tue, Dec 1: Cash in Rp8,000,000\.00 \(1 transaction\), Cash out Rp0\.00 \(0 transactions\)"/,
    );
    expect(html).toContain(
      '<span class="hp-day__num">1</span><span class="hp-day__dow">tue</span>',
    );
    expect(html).toMatch(/data-day="5" data-weekend="true" data-we-pos="sat"/);
    expect(html).toMatch(/data-day="6" data-weekend="true" data-we-pos="sun"/);
    expect(html).toMatch(/data-day="12" data-weekend="true" data-we-pos="sat"/);
    expect(html).toMatch(/data-day="13" data-weekend="true" data-we-pos="sun"/);
    expect(html).toContain(
      '<span class="hp-day__num">6</span><span class="hp-day__dow">sun</span>',
    );
    // Akhir pekan Desember 2026: 5-6, 12-13, 19-20, 26-27.
    expect(html.match(/data-weekend="true"/g)?.length).toBe(8);
    expect(html).toContain(
      '<span class="hp-yaxis__top">+Rp8M</span><span class="hp-yaxis__zero">0</span><span class="hp-yaxis__bottom">−Rp200k</span>',
    );
    expect(html).toContain('6 tx in Dec');
    expect(html).toContain('Sat–Sun');
    // Hari dengan arus kas terverifikasi terbesar menjadi pinned day default (1 Des).
    expect(html).toContain('<span class="hp-pin__day">Tue, Dec 1</span>');
    expect(html).toContain('class="hp-pin__in">Rp8,000,000.00</strong> (1)');
    expect(html).toContain('Net <strong>+Rp8,000,000.00</strong>');
    expect(html).toContain('aria-label="Daily chart metric"');
    expect(html).toContain('<button type="button" aria-pressed="true">Value (In / Out)</button>');
    expect(html).toContain('<button type="button" aria-pressed="false">Tx count</button>');
  });

  it('menyesuaikan jumlah hari, posisi akhir pekan, dan tick untuk November 2026', () => {
    const html = renderHome(buildHomeData(twoMonthReports(), { month: '2026-11' }));

    expect(html.match(/class="hp-day"/g)?.length).toBe(30);
    // 1 November 2026 adalah Minggu tanpa Sabtu di bulan yang sama.
    expect(html).toMatch(/data-day="1" data-weekend="true" data-we-pos="single"/);
    expect(html).toMatch(/data-day="7" data-weekend="true" data-we-pos="sat"/);
    expect(html).toMatch(/data-day="8" data-weekend="true" data-we-pos="sun"/);
    expect(html).toContain(
      '<span class="hp-day__num">1</span><span class="hp-day__dow">sun</span>',
    );
    expect(html.match(/data-weekend="true"/g)?.length).toBe(9);
    expect(html).toContain('class="hp-yaxis__top">+Rp5M</span>');
    expect(html).toContain('class="hp-yaxis__bottom">−Rp30k</span>');
  });

  it('tidak menghitung pembelian kartu sebagai Cash out harian dan menampilkan tick nol bila tidak ada arus', () => {
    const october = renderHome(buildHomeData(cardReports(), { month: '2026-10' }));

    expect(october.match(/class="hp-day"/g)?.length).toBe(31);
    expect(october).toContain('class="hp-yaxis__top">+Rp0</span>');
    expect(october).toContain('class="hp-yaxis__bottom">−Rp0</span>');
    expect(october).toContain('0 tx in Oct');
    expect(october).toContain('<span class="hp-pin__day">Thu, Oct 1</span>');
  });
});
