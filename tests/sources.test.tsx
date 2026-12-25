import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { analyzeEvents } from '../src/analysis/events';
import { analyzeOwnership } from '../src/analysis/ownership';
import { money, type ImportResult, type Statement } from '../src/model';
import { emptyRules } from '../src/store';
import { SinyalShell } from '../src/ui/SinyalShell';
import { SourcesView, type ReportEntry, type SourcesViewProps } from '../src/views/SourcesView';
import { TransaksiView } from '../src/views/TransaksiView';

function statement(overrides: Partial<Statement> = {}): Statement {
  return {
    provider: 'BCA',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    account: 'Rekening Tahapan •••• 4821',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    openingBalance: money(1_000_000),
    closingBalance: money(1_500_000),
    rows: [
      {
        date: '2026-12-02',
        description: 'KOPI SINTETIS',
        kind: 'debit',
        entryType: 'payment',
        amount: money(-45_000),
        balance: money(1_500_000),
        pages: [1],
      },
    ],
    warnings: [],
    ...overrides,
  };
}

function result(fileName: string, overrides: Partial<ImportResult> = {}): ImportResult {
  return {
    fileName,
    status: 'ok',
    statements: [statement()],
    warnings: [],
    pageCount: 2,
    fingerprint: fileName.padEnd(64, 'a').slice(0, 64),
    pageFingerprints: ['b'.repeat(64)],
    ...overrides,
  };
}

function entry(key: string, importResult: ImportResult): ReportEntry {
  return { key, id: key, result: importResult, saveState: 'saved' };
}

function renderSources(overrides: Partial<SourcesViewProps> = {}) {
  const entries = overrides.entries ?? [];
  const rules = emptyRules();
  const events = analyzeEvents(entries, rules).events;
  const ownership = analyzeOwnership(events, rules);
  const props: SourcesViewProps = {
    entries,
    rules,
    ownershipAnalysis: ownership,
    canonicalEvents: events,
    storageStatus: 'ready',
    persistedReports: entries.filter((item) => item.saveState === 'saved').length,
    persistedTransactions: entries.reduce(
      (total, item) =>
        total +
        item.result.statements.reduce((sum, itemStatement) => sum + itemStatement.rows.length, 0),
      0,
    ),
    unsavedReports: 0,
    hasRules: false,
    busy: false,
    locked: false,
    dragging: false,
    globalError: null,
    onOpenPicker: () => undefined,
    onDragOver: () => undefined,
    onDragLeave: () => undefined,
    onDrop: () => undefined,
    onRequestDelete: () => undefined,
    onRequestClearAll: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(<SourcesView {...props} />);
}

const mismatchClosing = {
  openingBalance: money(100_000_000),
  closingBalance: money(130_000_000),
  rows: [
    {
      date: '2026-12-02',
      description: 'SETORAN SINTETIS',
      kind: 'credit' as const,
      entryType: 'transfer' as const,
      amount: money(50_000_000),
      balance: money(150_000_000),
      pages: [1],
    },
  ],
};
const mismatchWarning = {
  code: 'balance-mismatch' as const,
  message: 'Closing balance differs.',
  severity: 'warning' as const,
  expected: money(150_000_000),
  actual: money(130_000_000),
  difference: money(-20_000_000),
};
const mismatchEntry = entry(
  'bca-mismatch',
  result('bca-selisih.pdf', {
    statements: [statement({ ...mismatchClosing, warnings: [mismatchWarning] })],
    warnings: [mismatchWarning],
  }),
);

const verifiedEntry = entry('bca-ok', result('bca-ok.pdf'));

const gojekEntry = entry(
  'gojek-est',
  result('gojek.pdf', {
    statements: [
      statement({
        provider: 'Gojek',
        variant: 'riwayat-pesanan',
        account: undefined,
        kind: 'estimate',
        openingBalance: undefined,
        closingBalance: undefined,
        rows: [
          {
            date: '2026-12-12',
            time: '19:05',
            description: 'GoFood · Warung Sintetis',
            kind: 'debit',
            service: 'GoFood',
            paymentMethod: 'GoPay',
            externalId: 'ORD-SINTETIS-1',
            amount: money(-32_000),
            pages: [1],
          },
        ],
      }),
    ],
  }),
);

const rejectedEntry: ReportEntry = {
  key: 'scan',
  id: 'scan',
  saveState: 'not-persisted',
  result: {
    fileName: 'pindai.pdf',
    status: 'scan',
    statements: [],
    warnings: [{ code: 'scanned-pdf', message: 'No text layer.', severity: 'error' }],
  },
};

describe('SourcesView (Tri-Pane Audit)', () => {
  it('menampilkan onboarding fokus saat 0 laporan tanpa intro/info berlebih', () => {
    const html = renderSources();
    expect(html).toContain('src-onboarding');
    expect(html).toContain('SOURCES');
    expect(html).toContain('Add your first report');
    expect(html).toContain('Choose or drop PDFs here');
    expect(html).toContain('Read locally. Saved in this browser only.');
    expect(html).not.toContain('Stored in this browser');
    expect(html).not.toContain('storage-panel');
    expect(html).not.toContain('sy-storage');
    expect(html).not.toContain('WHAT REKON SHOWS');
    expect(html).not.toContain('sy-info-card');
    expect(html).not.toContain('LOCAL STATEMENT READER');
    expect(html).not.toContain('sy-report-intro');
    expect(html).not.toContain('tp-layout');
    expect(html).not.toContain('src-compact-dropzone');
  });

  it('mengunci dropzone onboarding selama data tersimpan dimuat', () => {
    const html = renderSources({ storageStatus: 'loading', locked: true });
    const tag = /<button[^>]*class="[^"]*\bsy-dropzone\b[^"]*"[^>]*>/.exec(html)?.[0] ?? '';
    expect(tag).toContain('disabled');
  });

  it('merender rail provider, tabel, dan inspector mismatch tanpa strip validasi global', () => {
    const entries = [verifiedEntry, mismatchEntry, gojekEntry, rejectedEntry];
    const html = renderSources({ entries });
    expect(html).not.toContain('src-compact-dropzone');
    expect(html).not.toContain('src-status-strip');
    expect(html).not.toContain('Import quality summary');
    const draggingHtml = renderSources({ entries, dragging: true });
    expect(draggingHtml).toContain('src-drop-overlay');
    expect(draggingHtml).toContain('Drop PDFs to import');
    expect(html).toContain('<b>Expected</b> Rp1.500.000,00');
    expect(html).toContain('<b>Recorded</b> Rp1.300.000,00');
    expect(html).toContain('<b>Difference</b> -Rp200.000,00');
    expect(html.match(/Balance mismatch/g)?.length).toBe(1);
    expect(html).toContain('Could not be read');
    expect(html).toContain('Gojek · Order history');
    expect(html).toContain('Rules &amp; storage');
    expect(html).toContain('bca-selisih.pdf');
    expect(html).toContain('Statement audit');
    expect(html).toContain('Balance mismatch');
    expect(html).toContain('Inspect raw rows (1)');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('Delete report');
    expect(html).not.toContain('class="ct-raw"');

    const detailHead =
      /<header class="detail-head src-detail-head">([\s\S]*?)<\/header>/.exec(html)?.[1] ?? '';
    expect(detailHead).toContain('<h2 id="sources-table-heading" tabindex="-1">BCA</h2>');
    expect(detailHead.match(/<p[\s>]/g)?.length).toBe(1);
    expect(detailHead).not.toContain('sy-eyebrow');
    expect(detailHead).not.toContain('src-est-meta');
    expect(detailHead).not.toContain('click a row to audit');
    expect(detailHead).not.toContain('newest period first');
    expect(detailHead).toContain('2 statements · newest first</p>');

    const sidecarHead =
      /<header class="ct-sidecar__head">([\s\S]*?)<\/header>/.exec(html)?.[1] ?? '';
    expect(sidecarHead).toContain('<h3>bca-selisih.pdf</h3>');
    expect(sidecarHead).not.toContain('<p');
    expect(sidecarHead).not.toContain('Bank account');
  });

  it('menampilkan grup perkiraan Gojek terpisah saat dipilih', () => {
    const html = renderSources({ entries: [gojekEntry] });
    expect(html).toContain('id="estimates-heading"');
    expect(html).toContain('Gojek · Order history');
    expect(html).toContain('Outside verified totals · 1 statement · newest first');
    expect(html).not.toContain('src-est-meta');
    expect(html).toContain('Not included in verified totals');
    expect(html).toContain('Inspect raw rows (1)');
  });

  it('tidak menampilkan label positif validasi dan menyiapkan raw rows sebagai dialog modal', () => {
    const balancedEntry = entry(
      'bca-balanced',
      result('bca-balanced.pdf', {
        statements: [
          statement({
            openingBalance: money(1_000_000),
            closingBalance: money(955_000),
            rows: [
              {
                date: '2026-12-02',
                description: 'KOPI SINTETIS',
                kind: 'debit',
                entryType: 'payment',
                amount: money(-45_000),
                balance: money(955_000),
                pages: [1],
              },
            ],
          }),
        ],
      }),
    );
    const html = renderSources({ entries: [balancedEntry] });

    expect(html).toContain('Inspect raw rows (1)');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain(
      '<dialog class="dialog raw-rows-dialog sy-dialog" aria-labelledby="raw-rows-title">',
    );
    expect(html).toContain('aria-label="Close raw rows"');
    expect(html).toMatch(
      /<dialog class="dialog raw-rows-dialog sy-dialog"[^>]*>[\s\S]*<table class="ledger-table">/,
    );
    expect(html).not.toContain('Balances and totals match this file');
    expect(html).not.toContain('Hide raw rows');
    expect(html).not.toContain('class="ct-raw"');
  });

  it('menampilkan alasan penolakan tanpa raw rows untuk berkas gagal baca', () => {
    const html = renderSources({ entries: [rejectedEntry] });
    expect(html).toContain('Could not be read');
    expect(html).toContain('Scanned PDF with no text');
    expect(html).toContain('No raw rows available');
    expect(html).toContain('src-discrepancy--danger');
  });
});

describe('Transactions Sources tab contract', () => {
  it('menempatkan Import PDF di baris tab sisi kanan dan bukan di topbar', () => {
    const rules = emptyRules();
    const html = renderToStaticMarkup(
      <TransaksiView
        events={[]}
        rules={rules}
        ownershipAnalysis={analyzeOwnership([], rules)}
        filters={{ month: null, currency: 'IDR', project: 'semua' }}
        filterOptions={{ months: [], currencies: ['IDR'], projectTags: [] }}
        mode="table"
        sourceCount={0}
        onImportPdf={() => undefined}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    expect(html).toMatch(
      /class="sy-tx-tab-row"[\s\S]*class="sy-tabs sy-tx-tabs"[\s\S]*<\/div><button[^>]*class="sy-btn sy-btn--primary sy-tx-import"[^>]*aria-label="Import PDF"[\s\S]*Import PDF<\/span><\/button><\/div>/,
    );
  });

  it('menampilkan 3 tab, Sources aktif dengan dot peringatan, dan panel tanpa FilterBar', () => {
    const rules = emptyRules();
    const html = renderToStaticMarkup(
      <TransaksiView
        events={[]}
        rules={rules}
        ownershipAnalysis={analyzeOwnership([], rules)}
        filters={{ month: null, currency: 'IDR', project: 'semua' }}
        filterOptions={{ months: [], currencies: ['IDR'], projectTags: [] }}
        mode="sources"
        sourceCount={3}
        sourceHasWarning
        sourceWarningTone="coral"
        sourcesPanel={<p>Sources panel content</p>}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    expect(html).toContain('id="transactions-mode-sources"');
    expect(html).toContain('id="transactions-mode-table"');
    expect(html).toContain('id="transactions-mode-decision"');
    expect(html.indexOf('id="transactions-mode-sources"')).toBeLessThan(
      html.indexOf('id="transactions-mode-table"'),
    );
    expect(html.indexOf('id="transactions-mode-table"')).toBeLessThan(
      html.indexOf('id="transactions-mode-decision"'),
    );
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('Sources (3)');
    expect(html).toContain('dot dot--danger');
    expect(html).toContain('id="transactions-panel-sources"');
    expect(html).toContain('Sources panel content');
    expect(html).not.toContain('class="filter-bar');
  });

  it('menjaga navigasi utama hanya tiga tujuan', () => {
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
    expect(html).toContain('<span>Home</span>');
    expect(html).toContain('<span>Cashflow</span>');
    expect(html).toContain('<span>Transactions</span>');
    expect(html).not.toContain('Reports');
    expect(html).not.toContain('href="reports"');
  });
});
