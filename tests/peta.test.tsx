import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { analyzeEvents, type AnalysisReport } from '../src/analysis/events';
import { analyzeFlow, type FlowLinkVM, type FlowMapVM } from '../src/analysis/flow';
import { analyzeOwnership } from '../src/analysis/ownership';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';
import { SinyalShell } from '../src/ui/SinyalShell';
import { buildFilterOptions, normalizeFilters } from '../src/ui/filters';
import { FlowDrawer } from '../src/views/FlowDrawer';
import { FlowList } from '../src/views/FlowList';
import { FlowMapSvg } from '../src/views/FlowMapSvg';
import { PetaView } from '../src/views/PetaView';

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

function report(key: string, name: string, statements: Statement[]): AnalysisReport {
  const result: ImportResult = {
    fileName: `contoh-${name}.pdf`,
    status: 'ok',
    statements,
    warnings: [],
    pageCount: 4,
    fingerprint: key.padEnd(64, '4').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function mixedReports(): AnalysisReport[] {
  return [
    report('bank', 'bank-desember', [
      statement([
        row('2026-12-01', -rp(100_000), 'TRANSFER KE REK-GOPAY-01 A/N DOMPET CONTOH', 'transfer', {
          pages: [1],
        }),
        row('2026-12-02', -rp(150_000), 'TRANSFER KE REK-GOPAY-01 A/N DOMPET CONTOH', 'transfer', {
          pages: [2],
        }),
        row('2026-12-03', -rp(200_000), 'TRANSFER KE REK-GOPAY-01 A/N DOMPET CONTOH', 'transfer', {
          pages: [3],
        }),
      ]),
    ]),
    report('gopay', 'dompet-desember', [
      statement(
        [
          row('2026-12-01', rp(100_000), 'TOP UP DARI BANK CONTOH', 'topup'),
          row('2026-12-02', rp(150_000), 'TOP UP DARI BANK CONTOH', 'topup'),
          row('2026-12-03', rp(200_000), 'TOP UP DARI BANK CONTOH', 'topup', { pages: [4] }),
          row('2026-12-05', -rp(78_500), 'GOFOOD KEDAI CONTOH', 'payment', { pages: [4] }),
        ],
        { provider: 'GoPay', variant: 'dompet-digital', account: 'Dompet Contoh' },
      ),
    ]),
  ];
}

function buildPeta(reports: AnalysisReport[] = mixedReports()) {
  const rules: Rules = emptyRules();
  const events = analyzeEvents(reports, rules).events;
  const ownership = analyzeOwnership(events, rules);
  const options = buildFilterOptions(events, rules, ownership);
  const filters = normalizeFilters(
    { month: '2026-12', currency: 'IDR', project: 'semua' },
    options,
  );
  const map = analyzeFlow({
    events,
    rules,
    ownership,
    reports,
    month: '2026-12',
    currency: 'IDR',
    project: 'semua',
  });
  return { map, filters, options, events, ownership, rules };
}

function renderPeta(overrides: Partial<Parameters<typeof PetaView>[0]> = {}) {
  const data = buildPeta();
  return renderToStaticMarkup(
    <PetaView
      map={data.map}
      filters={data.filters}
      filterOptions={data.options}
      hasReports
      onFiltersChange={() => undefined}
      onClearProjectFilter={() => undefined}
      {...overrides}
    />,
  );
}

describe('Cashflow #14/#24: navigation, display, and drawer', () => {
  it('menampilkan tiga tujuan utama dan badge keputusan di item Transactions dengan Cashflow aktif', () => {
    const html = renderToStaticMarkup(
      <SinyalShell view="peta" title="Cashflow" headingId="peta-heading" pendingReview={1}>
        <p>Content</p>
      </SinyalShell>,
    );
    expect(html).toContain('href="cashflow"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Transactions, 1 pending decisions"');
    expect(html).toContain('class="sy-nav-badge" aria-hidden="true">1</span>');
    expect(html).not.toContain('href="reviews"');
    expect(html).not.toContain('sy-inbox-btn');
    const labels = ['Home', 'Cashflow', 'Transactions'];
    const positions = labels.map((label) => html.indexOf(`<span>${label}</span>`));
    expect(positions.every((pos) => pos >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(html).not.toContain('<span>Reports</span>');
  });

  it('menampilkan empty state tanpa laporan dan empty state khusus perkiraan Gojek', () => {
    const data = buildPeta();
    const noReports = renderToStaticMarkup(
      <PetaView
        map={data.map}
        filters={data.filters}
        filterOptions={data.options}
        hasReports={false}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(noReports).toContain('No cash flow to show yet.');
    expect(noReports).toContain('Import a report first so Rekon can map how funds move.');
    expect(noReports).toContain('Add a report');
    expect(noReports).toContain('href="transactions?mode=sources"');
    expect(noReports).not.toContain('View filters');

    const onlyEstimates = renderToStaticMarkup(
      <PetaView
        map={{ ...data.map, hasFlows: false, nodes: [], links: [] }}
        filters={data.filters}
        filterOptions={data.options}
        hasReports
        onlyEstimates
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(onlyEstimates).toContain(
      'Gojek orders need payment evidence to appear on the Cashflow map.',
    );
    expect(onlyEstimates).toContain('See estimates in Sources');
    expect(onlyEstimates).toContain('href="transactions?mode=sources&amp;focus=estimates"');
  });

  it('merender header, filter bersama, metrik, SVG tiga kolom, legenda, dan Daftar jalur', () => {
    const data = buildPeta();
    const expenseLink = data.map.links.find((link) => link.kind === 'expense')!;
    const html = renderPeta({ selectedLinkId: expenseLink.id });

    expect(html).toContain('Select a path to see its transactions and source evidence.');
    expect(html).toContain('View filters');
    expect(html).toContain('Rp78.500,00');
    expect(html).toContain('Spending Rp78.500,00');
    expect(html).toContain('Internal transfers Rp450.000,00 (not included in Spending)');
    expect(html).toContain(
      'Internal transfer paths show money moving between your own accounts or wallets. The amount does not add to combined Spending.',
    );
    expect(html).toContain('EXTERNAL SOURCES');
    expect(html).toContain('ACCOUNTS &amp; WALLETS');
    expect(html).toContain('DESTINATIONS');
    expect(html).toContain('Food &amp; dining');
    expect(html).toContain('Dompet Contoh');
    expect(html).toContain('Mixed funding');
    expect(html).toContain(
      'Funds from several sources are mixed in this account. The available evidence is not enough to determine which source funded a specific purchase.',
    );
    expect(html).toContain('Paths');
    expect(html).toContain('aria-label="Dompet Contoh to Food &amp; dining"');
    expect(html).toContain('class="flow-drawer sy-drawer"');
    expect(html).toContain('PATH EVIDENCE');
    expect(html).toContain('Transactions on this path (1)');
    expect(html).toContain('contoh-dompet-desember.pdf');
    expect(html).toContain('aria-label="Open page 4 of contoh-dompet-desember.pdf"');
  });

  it('membuka drawer bukti sumber jalur dengan nama berkas, halaman, dan tombol ke PdfSourceDialogs', () => {
    const data = buildPeta();
    const expense = data.map.links.find((link) => link.kind === 'expense')!;
    const html = renderToStaticMarkup(
      <FlowDrawer
        link={expense}
        fromLabel="Dompet Contoh"
        toLabel="Food & dining"
        onClose={() => undefined}
        onOpenPage={() => undefined}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Close path details"');
    expect(html).toContain('PATH EVIDENCE');
    expect(html).toContain('Dompet Contoh to Food &amp; dining');
    expect(html).toContain('Rp78.500,00');
    expect(html).toContain('Spending');
    expect(html).toContain('1 transaction');
    expect(html).toContain('Mixed funding');
    expect(html).toContain(
      'Funds from several sources are mixed in this account. The available evidence is not enough to determine which source funded a specific purchase.',
    );
    expect(html).toContain('Funding context');
    expect(html).toContain('Transactions on this path (1)');
    expect(html).toContain('Source evidence');
    expect(html).toContain('contoh-dompet-desember.pdf');
    expect(html).toContain('Page 4');
    expect(html).toContain('aria-label="Open page 4 of contoh-dompet-desember.pdf"');
    expect(html).toContain('Close');
    expect(html).toContain(
      'This path shows spending from this account or wallet to that destination. The amount is counted once in Spending.',
    );
  });

  it('menampilkan jalur Transfer internal tanpa menggandakan Pengeluaran dengan bukti kedua sisi', () => {
    const data = buildPeta();
    const internal = data.map.links.find((link) => link.kind === 'internal-transfer')!;
    const fromLabel = data.map.nodes.find((node) => node.id === internal.fromNodeId)?.label ?? '';
    const toLabel = data.map.nodes.find((node) => node.id === internal.toNodeId)?.label ?? '';
    const html = renderToStaticMarkup(
      <FlowDrawer
        link={internal}
        fromLabel={fromLabel}
        toLabel={toLabel}
        onClose={() => undefined}
        onOpenPage={() => undefined}
      />,
    );
    expect(html).toContain('Internal transfer');
    expect(html).toContain('Does not add to Spending');
    expect(html).toContain('3 transactions');
    expect(html).toContain('Outgoing from Rekening Contoh A');
    expect(html).toContain('Incoming to Dompet Contoh');
    expect(html).toContain('contoh-bank-desember.pdf');
    expect(html).toContain('contoh-dompet-desember.pdf');
    expect(html).toContain('Page 1');
    expect(html).toContain('Page 4');
  });

  it('menyediakan SVG tiga kolom yang bisa difokus dan diaktifkan lewat keyboard serta daftar jalur', () => {
    const data = buildPeta();
    const expense = data.map.links.find((link) => link.kind === 'expense')!;
    const svg = renderToStaticMarkup(
      <FlowMapSvg map={data.map} selectedLinkId={expense.id} onSelectLink={() => undefined} />,
    );
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="0 0 1100');
    expect(svg).toContain('role="button"');
    expect(svg).toContain('tabindex="0"');
    expect(svg).toContain('aria-label="Dompet Contoh to Food &amp; dining');
    expect(svg).toContain('Mixed funding');
    expect(svg).toContain('flow-mixed');

    const list = renderToStaticMarkup(
      <FlowList map={data.map} selectedLinkId={expense.id} onSelectLink={() => undefined} />,
    );
    expect(list).toContain('Paths');
    expect(list).toContain('aria-label="Dompet Contoh to Food &amp; dining"');
    expect(list).toContain('Does not add to Spending');
    expect(list).toContain('Rekening Contoh A');
  });

  it('menampilkan empty state filter tanpa jalur beserta tombol hapus filter proyek bila perlu', () => {
    const data = buildPeta();
    const emptyMap: FlowMapVM = { ...data.map, links: [], nodes: [], hasFlows: false };
    const html = renderToStaticMarkup(
      <PetaView
        map={emptyMap}
        filters={{ ...data.filters, project: 'tanpa' }}
        filterOptions={{ ...data.options, projectTags: ['Proyek Contoh A'] }}
        hasReports
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('No cash flow for this filter.');
    expect(html).toContain('Change the month, currency, or project tag.');
    expect(html).toContain('Clear project filter');
  });

  it('menandai jalur perlu ditinjau dengan catatan ketidakpastian dan tombol Open transfer in Transactions', () => {
    const reports = [
      report('bank', 'bank-desember', [
        statement([
          row('2026-12-10', -rp(120_000), 'TRANSFER KE REK-CONTOH-02 A/N REKENING B', 'transfer'),
        ]),
      ]),
    ];
    const data = buildPeta(reports);
    const link: FlowLinkVM | undefined = data.map.links.find(
      (item) => item.kind === 'needs-review',
    );
    expect(link).toBeDefined();
    const html = renderToStaticMarkup(
      <FlowDrawer
        link={link!}
        fromLabel="Rekening Contoh A"
        toLabel="Needs review"
        onClose={() => undefined}
        onOpenReview={() => undefined}
      />,
    );
    expect(html).toContain('Needs review');
    expect(html).toContain('Open transfer in Transactions');
    expect(html).not.toContain('Open transfer in Reviews');
  });
});
