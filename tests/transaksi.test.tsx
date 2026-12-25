import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  BUILT_IN_CATEGORIES,
  resolveCategory,
  type CategoryResolution,
} from '../src/analysis/categories';
import { analyzeEvents, type AnalysisReport, type CanonicalEvent } from '../src/analysis/events';
import { analyzeOwnership, type OwnershipAnalysis } from '../src/analysis/ownership';
import { CategoryDialog } from '../src/dialogs/CategoryDialog';
import { ProjectTagDialog } from '../src/dialogs/ProjectTagDialog';
import { RuleDeleteDialog } from '../src/dialogs/RuleDeleteDialog';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';
import { EvidenceChip } from '../src/ui/Evidence';
import { FilterBar } from '../src/ui/FilterBar';
import { buildFilterOptions, normalizeFilters, type FilterState } from '../src/ui/filters';
import { SinyalShell } from '../src/ui/SinyalShell';
import { categoryLabel } from '../src/ui/categories';
import { StoredRulesPanel } from '../src/views/StoredRulesPanel';
import { TransaksiView } from '../src/views/TransaksiView';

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

function report(key: string, rows: Row[]): AnalysisReport {
  const result: ImportResult = {
    fileName: `contoh-${key}.pdf`,
    status: 'ok',
    statements: [statement(rows)],
    warnings: [],
    pageCount: 4,
    fingerprint: key.padEnd(64, '4').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function fixture(): {
  events: CanonicalEvent[];
  ownership: OwnershipAnalysis;
  rules: Rules;
  purchaseA: CanonicalEvent;
  purchaseB: CanonicalEvent;
  transfer: CanonicalEvent;
} {
  const reports = [
    report('des', [
      row('2026-12-12', -4_500_000, 'PEMBELIAN KEDAI CONTOH', 'payment', { pages: [4] }),
      row('2026-12-12', -2_500_000, 'PEMBELIAN KEDAI CONTOH', 'payment', { pages: [1] }),
      row('2026-12-13', -5_000_000, 'TRANSFER KE REKENING CONTOH B', 'transfer', {
        pages: [5],
      }),
      row('2026-12-14', 5_000_000, 'GAJI SINTETIS', 'transfer', { pages: [1] }),
      row('2026-12-15', -20_000_000, 'TARIK TUNAI ATM', 'other', { pages: [2] }),
    ]),
    report('nov', [row('2026-11-10', -1_500_000, 'PEMBELIAN NOVEMBER', 'payment')]),
  ];
  const events = analyzeEvents(reports, emptyRules()).events;
  const purchaseA = events.find(
    (event) => event.date === '2026-12-12' && event.amount.minor === -4_500_000,
  )!;
  const purchaseB = events.find(
    (event) => event.date === '2026-12-12' && event.amount.minor === -2_500_000,
  )!;
  const transfer = events.find((event) => event.description.startsWith('TRANSFER KE'))!;
  const ownership = analyzeOwnership(events, emptyRules());
  let rules: Rules = {
    ...emptyRules(),
    categoryCorrections: { [purchaseA.id]: 'lainnya' },
    merchantRules: [
      {
        id: 'merchant:pembelian-kedai-contoh',
        merchantKey: 'PEMBELIAN KEDAI CONTOH',
        merchantLabel: 'PEMBELIAN KEDAI CONTOH',
        categoryId: 'makan-minum',
        createdAt: '2026-12-22T08:00:00.000Z',
      },
    ],
  };
  rules = {
    ...rules,
    projectTags: { [purchaseA.id]: 'Proyek Contoh A' },
    projectTagNames: ['Proyek Contoh A'],
  };
  return { events, ownership, rules, purchaseA, purchaseB, transfer };
}

function baseFilters(overrides: Partial<FilterState> = {}): FilterState {
  return { month: '2026-12', currency: 'IDR', project: 'semua', ...overrides };
}

function renderTransaksi(filters: FilterState = baseFilters()) {
  const data = fixture();
  const options = buildFilterOptions(data.events, data.rules, data.ownership);
  const normalized = normalizeFilters(filters, options);
  return renderToStaticMarkup(
    <TransaksiView
      events={data.events}
      rules={data.rules}
      ownershipAnalysis={data.ownership}
      filters={normalized}
      filterOptions={options}
      onFiltersChange={() => undefined}
      onClearProjectFilter={() => undefined}
      onSaveCategoryCorrection={async () => true}
      onRemoveCategoryCorrection={async () => true}
      onSaveMerchantRule={async () => true}
      onSaveProjectTag={async () => true}
    />,
  );
}

describe('Transaksi, filter bersama, dan Kategori #12', () => {
  it('mengaktifkan Transaksi di navigasi utama shell Sinyal bersama Home dan Cashflow', () => {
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
    expect(html).toContain('href="transactions"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('<span>Transactions</span>');
    expect(html).toContain('<span>Home</span>');
    expect(html).toContain('<span>Cashflow</span>');
    expect(html).not.toContain('<span>Reports</span>');
    expect(html).not.toContain('TRANSACTIONS / ALL');
    expect(html).not.toContain('class="sy-count"');
    expect(html).not.toContain('Local data only');
    expect(html).not.toContain('Local only');
    expect(html).not.toContain('sy-local-pill');
    expect(html).not.toContain('sy-foot');
    expect(html).not.toContain('sy-rail');
    expect(html).not.toContain('sy-avatar');
    expect(html).not.toContain('>RK<');
    expect(html).toContain(
      '<span class="sy-brand__word" aria-hidden="true">rekon<span>.</span></span>',
    );
    expect(html).toContain('class="sy-dock-nav"');
    for (const iconClass of ['lucide-house', 'lucide-waypoints', 'lucide-receipt-text']) {
      expect(html).toContain(iconClass);
    }
    expect(html).not.toContain('lucide-chart-column');
    expect(html).not.toContain('lucide-inbox');
    expect(html).not.toContain('sy-inbox-btn');
    expect(html).not.toContain('href="reviews"');
  });

  it('menonaktifkan tautan Cashflow di navigasi saat belum ada sumber', () => {
    const html = renderToStaticMarkup(
      <SinyalShell
        view="ringkasan"
        title="Monthly overview"
        headingId="home-heading"
        pendingReview={0}
        hasReports={false}
      >
        <p>Content</p>
      </SinyalShell>,
    );
    expect(html).not.toContain('href="cashflow"');
    expect(html).toMatch(/<a[^>]*class="sy-dock__item is-disabled"[^>]*aria-disabled="true"/);
    expect(html).toMatch(/<a[^>]*class="sy-bottomnav__item is-disabled"[^>]*aria-disabled="true"/);
  });

  it('merender filter bersama dengan IDR default, kontrol bulan, dan opsi Penanda proyek', () => {
    const data = fixture();
    const options = buildFilterOptions(data.events, data.rules, data.ownership);
    const html = renderToStaticMarkup(
      <FilterBar
        filters={baseFilters()}
        options={options}
        onChange={() => undefined}
        onClearProject={() => undefined}
        extraFilter={<span className="filter-extra-test">Type filter</span>}
        trailing={<span className="filter-trailing-test">Status and actions</span>}
      />,
    );
    expect(html).toContain('Month');
    expect(html).toContain('Currency');
    expect(html).toContain('Tag');
    expect(html).toContain('aria-label="Previous month: November 2026"');
    expect(html).toContain('aria-label="Next month" disabled=""');
    expect(html).toContain('<span class="sy-select-value">December 2026</span>');
    expect(html).toContain('<span class="sy-select-value">IDR</span>');
    expect(html).toContain('<span class="sy-select-value">All tags</span>');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('<span class="filter-extra-test">Type filter</span>');
    expect(html).toContain('<span class="filter-trailing-test">Status and actions</span>');
    expect(html.indexOf('filter-extra-test')).toBeGreaterThan(html.indexOf('id="filter-project"'));
    expect(html.indexOf('filter-trailing-test')).toBeGreaterThan(html.indexOf('filter-extra-test'));
  });

  it('merender chip bukti ringkas dengan tombol halaman sebagai sibling grup file dan meta', () => {
    const html = renderToStaticMarkup(
      <EvidenceChip
        label="Evidence 1"
        evidence={{
          id: 'ev-1',
          reportKey: 'rep-1',
          reportId: 'rep-1',
          fileName: 'gopay-feb-2026.pdf',
          provider: 'GoPay',
          accountLabel: 'GoPay Tabungan',
          pages: [3],
          statementIndex: 0,
          rowIndex: 0,
        }}
        onOpenPage={() => undefined}
      />,
    );

    expect(html).toContain('class="evidence-chip sy-evidence-chip"');
    expect(html).toContain('>Evidence 1</span>');
    expect(html).toContain(
      '<div class="evidence-main sy-evidence-main"><span class="evidence-file sy-evidence-file">gopay-feb-2026.pdf</span><span class="evidence-meta sy-evidence-meta">GoPay · GoPay Tabungan</span></div><span class="sy-evidence-pages">',
    );
    expect(html).not.toContain('class="source-page"');
    expect(html).toContain('Page 3');
    expect(html).toContain('aria-label="Open page 3 of gopay-feb-2026.pdf"');
    expect(html).toMatch(/<button[^>]*class="source-page source-page-btn"[^>]*>Page 3<\/button>/);
  });

  it('menampilkan tabel transaksi ringkas lima kolom tanpa bukti, dengan kontrol kategori dan Penanda proyek inline', () => {
    const html = renderTransaksi();

    expect(html).not.toContain('view-lead');
    expect(html).toContain('Transactions table');
    expect(html).toContain('sy-tx-table');
    expect(html).toContain('<span class="sy-select-value">All transaction types</span>');
    expect(html).toContain('aria-label="Transaction views"');
    expect(html).toContain('Showing 1-5 of 5 transactions');
    expect(html).not.toContain('PEMBELIAN NOVEMBER');
    expect(html).not.toContain('No transactions for this filter.');

    expect(html).toContain('sy-tx-category-btn');
    expect(html).toContain('Other');
    expect(html).toContain('Category source: Transaction correction');
    expect(html).toContain('Food &amp; dining');
    expect(html).toContain('Category source: Merchant rule');
    expect(html).toContain('Proyek Contoh A');
    expect(html).toContain('sy-tx-tag-empty');
    expect(html).toContain('Add tag');
    expect(html).not.toContain('Not applicable');
    expect(html).toContain('Needs review');
    expect(html).toContain('Untracked funds');
    expect(html).toContain('Income');
    expect(html).not.toContain('evidence-toggle');
    expect(html).not.toContain('>Evidence<');
    expect(html).toContain('Rows per page');
    expect(html).toContain('aria-label="Rows per page"');
    expect(html).toContain('<span class="sy-select-value">25</span>');
    expect(html).toContain('aria-label="Transactions pagination"');
    expect(html).toContain('aria-label="Page 1"');
    expect(html).toContain('aria-current="page"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Previous page"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Next page"/);
    expect(html).not.toContain('Show 50 more transactions');
    expect(html).not.toContain('kind-filter-label');
    expect(html).not.toContain('>Show<');
    expect(html).toContain('aria-label="Transaction type"');
    expect(html).toContain('Month');
  });

  it('membagi daftar transaksi menjadi halaman 25 baris dengan tombol halaman', () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row('2026-12-15', -(1_000_000 + index), `PEMBELIAN CONTOH ${index + 1}`, 'payment'),
    );
    const rules = emptyRules();
    const events = analyzeEvents([report('bulk', rows)], rules).events;
    const ownership = analyzeOwnership(events, rules);
    const options = buildFilterOptions(events, rules, ownership);
    const html = renderToStaticMarkup(
      <TransaksiView
        events={events}
        rules={rules}
        ownershipAnalysis={ownership}
        filters={normalizeFilters(baseFilters(), options)}
        filterOptions={options}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );

    expect(html).toContain('Showing 1-25 of 30 transactions');
    expect(html.match(/<tr class="tx-row"/g)?.length).toBe(25);
    expect(html).toContain('aria-label="Page 1"');
    expect(html).toContain('aria-label="Page 2"');
    expect(html).not.toContain('aria-label="Page 3"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Previous page"/);
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*aria-label="Next page"/);
  });

  it('menyaring dengan Penanda proyek dan menyediakan tombol Hapus filter Penanda proyek', () => {
    const html = renderTransaksi(baseFilters({ project: 'Proyek Contoh A' }));

    expect(html).toContain('Clear tag filter');
    expect(html).toContain('Showing 1-1 of 1 transactions');
    expect(html).toContain('Other');
    expect(html).not.toContain('TRANSFER KE REKENING CONTOH B');
    expect(html).not.toContain('Rp25.000,00');
    expect(html).not.toContain('Rp50.000,00');
  });

  it('menampilkan empty state saat belum ada data atau filter kosong', () => {
    const emptyOptions = { months: [], currencies: ['IDR'], projectTags: [] };
    const noData = renderToStaticMarkup(
      <TransaksiView
        events={[]}
        rules={emptyRules()}
        ownershipAnalysis={{
          classifications: {},
          transfers: [],
          candidates: [],
          resolved: [],
          untracked: [],
          untrackedCandidates: [],
          resolvedUntracked: [],
          withdrawals: [],
          internalTransfers: [],
          pairs: [],
          rememberedAccounts: [],
          orphanDecisionKeys: [],
        }}
        filters={{ month: null, currency: 'IDR', project: 'semua' }}
        filterOptions={emptyOptions}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    expect(noData).toContain('No transactions yet.');
    expect(noData).toContain('Import a report first.');
    expect(noData).toContain('Add a report');
    expect(noData).not.toContain('Sources (0)');
    expect(noData).not.toContain('Needs decision (0)');
    expect(noData).toMatch(/<button[^>]*id="transactions-mode-table"[^>]*disabled=""/);
    expect(noData).toMatch(/<button[^>]*id="transactions-mode-decision"[^>]*disabled=""/);
    expect(noData).not.toMatch(/<button[^>]*id="transactions-mode-sources"[^>]*disabled=""/);

    const emptyFilter = renderToStaticMarkup(
      <TransaksiView
        events={fixture().events}
        rules={fixture().rules}
        ownershipAnalysis={fixture().ownership}
        filters={baseFilters({ month: '2026-10', project: 'Proyek Contoh A' })}
        filterOptions={buildFilterOptions(fixture().events, fixture().rules, fixture().ownership)}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    expect(emptyFilter).toContain('No transactions for this filter.');
    expect(emptyFilter).toContain('Change the month, currency, or tag.');
    expect(emptyFilter).toContain('Clear tag filter');
  });

  it('merender dialog Ubah kategori dengan 10 pilihan, rantai prioritas, dan dua aksi simpan', () => {
    const data = fixture();
    const resolution: CategoryResolution = resolveCategory(data.purchaseA, data.rules);
    const html = renderToStaticMarkup(
      <CategoryDialog
        open
        event={data.purchaseA}
        resolution={resolution}
        merchantLabel="PEMBELIAN KEDAI CONTOH"
        hasCorrection
        otherAffectedCount={2}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onSaveCorrection={() => undefined}
        onSaveMerchantRule={() => undefined}
        onRemoveCorrection={() => undefined}
      />,
    );

    expect(html).toContain('Change category');
    expect(html).toContain('12/12/2026');
    expect(html).toContain('PEMBELIAN KEDAI CONTOH');
    expect(html).toContain('Rp45.000,00');
    expect(html).toContain('Category source:');
    expect(html).toContain('Transaction correction');
    expect(html).toContain('Merchant rule');
    expect(html).toContain('Default');
    expect(html).toContain('<legend>Choose a category</legend>');
    for (const category of BUILT_IN_CATEGORIES) {
      const label = categoryLabel(category.id, category.name);
      expect(html).toContain(label.replaceAll('&', '&amp;'));
    }
    expect(html).toContain(
      'Use this Category for transactions from the same merchant. A correction on an individual transaction still takes priority.',
    );
    expect(html).toContain(
      'Applies to 2 other transactions from this merchant (all months) that do not have their own correction.',
    );
    expect(html).toContain(
      'The correction for this transaction will be removed so it follows the new rule.',
    );
    expect(html).toContain('>Remove transaction correction</button>');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('>Save merchant rule</button>');
    expect(html).toContain('>Save for this transaction</button>');
  });

  it('menonaktifkan aturan merchant bila nama merchant tidak terbaca', () => {
    const event = fixture().purchaseA;
    const html = renderToStaticMarkup(
      <CategoryDialog
        open
        event={{ ...event, description: '', matchedOrder: undefined }}
        resolution={resolveCategory(event, emptyRules())}
        merchantLabel={null}
        hasCorrection={false}
        otherAffectedCount={0}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onSaveCorrection={() => undefined}
        onSaveMerchantRule={() => undefined}
        onRemoveCorrection={() => undefined}
      />,
    );
    expect(html).toContain(
      'Merchant rules are unavailable because no merchant name could be read.',
    );
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Save merchant rule<\/button>/);
    expect(html).not.toContain('Remove transaction correction');
  });

  it('merender dialog Penanda proyek dengan opsi tanpa penanda, registry tag, dan input tag baru', () => {
    const data = fixture();
    const html = renderToStaticMarkup(
      <ProjectTagDialog
        open
        event={data.purchaseB}
        currentTag={undefined}
        allTags={['Proyek Contoh A', 'Proyek Lama']}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain('Tag');
    expect(html).toContain(
      'Optional. Add a tag to filter costs tied to a specific job. Tags are separate from Category and apply only to this transaction.',
    );
    expect(html).toContain('No tag');
    expect(html).toContain('Proyek Contoh A');
    expect(html).toContain('Proyek Lama');
    expect(html).toContain('Create a new tag');
    expect(html).toContain('placeholder="Enter a tag name"');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('>Save tag</button>');
  });

  it('menampilkan aturan merchant tersimpan, jumlah pemakaian, dan dialog hapus aturan', () => {
    const data = fixture();
    const html = renderToStaticMarkup(
      <StoredRulesPanel
        rules={data.rules}
        ownershipAnalysis={data.ownership}
        canonicalEvents={data.events}
        onForgetAccount={() => undefined}
        onRemoveMerchantRule={() => undefined}
      />,
    );
    expect(html).toContain('Merchant rules (1)');
    expect(html).toContain('PEMBELIAN KEDAI CONTOH');
    expect(html).toContain('Food &amp; dining');
    expect(html).toContain('1 transaction use this rule');
    expect(html).toContain('>Delete rule</button>');
    expect(html).toContain('1 transaction correction');
    expect(html).toContain('1 tagged transaction');

    const empty = renderToStaticMarkup(
      <StoredRulesPanel
        rules={emptyRules()}
        ownershipAnalysis={{
          classifications: {},
          transfers: [],
          candidates: [],
          resolved: [],
          untracked: [],
          untrackedCandidates: [],
          resolvedUntracked: [],
          withdrawals: [],
          internalTransfers: [],
          pairs: [],
          rememberedAccounts: [],
          orphanDecisionKeys: [],
        }}
        canonicalEvents={[]}
        onForgetAccount={() => undefined}
        onRemoveMerchantRule={() => undefined}
      />,
    );
    expect(empty).toContain('No merchant rules yet.');
    expect(empty).toContain('No remembered destination accounts yet.');

    const dialog = renderToStaticMarkup(
      <RuleDeleteDialog
        open
        subjectLabel="PEMBELIAN KEDAI CONTOH → Makan & minum"
        affectedCount={2}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(dialog).toContain('Delete merchant rule?');
    expect(dialog).toContain('PEMBELIAN KEDAI CONTOH → Makan &amp; minum');
    expect(dialog).toContain(
      '2 transactions using this rule will fall back to their own corrections or the default Category.',
    );
    expect(dialog).toContain('Delete rule</button>');
  });
});
