import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  analyzeEvents,
  withDedupeDecision,
  type AnalysisReport,
  type EventsAnalysis,
} from '../src/analysis/events';
import { money, type ImportResult, type Row, type Statement } from '../src/model';
import { emptyRules } from '../src/store';
import { buildFilterOptions, normalizeFilters, type FilterState } from '../src/ui/filters';
import { TransaksiView, type DecisionQueueInput } from '../src/views/TransaksiView';

function row(date: string, minor: number, description: string): Row {
  return {
    date,
    description,
    kind: minor >= 0 ? 'credit' : 'debit',
    amount: money(minor),
    pages: [1],
  };
}

function report(key: string, rows: Row[]): AnalysisReport {
  const statement: Statement = {
    provider: 'Bank Contoh',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    account: 'Rekening Contoh A',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows,
    warnings: [],
  };
  const result: ImportResult = {
    fileName: `contoh-${key}.pdf`,
    status: 'ok',
    statements: [statement],
    warnings: [],
    pageCount: 2,
    fingerprint: key.padEnd(64, 'a').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function duplicateReports(): AnalysisReport[] {
  return [
    report('kiri', [row('2026-12-12', -4_500_000, 'Kedai Contoh')]),
    report('kanan', [row('2026-12-12', -4_500_000, 'Kedai Contoh')]),
  ];
}

const EMPTY_EVENTS: EventsAnalysis = {
  events: [],
  candidates: [],
  resolved: [],
  orphanDecisionKeys: [],
};

function renderTransactions(
  options: {
    mode?: 'table' | 'decisions';
    decision?: DecisionQueueInput;
    kindFilter?: 'semua' | 'perlu-ditinjau';
    filters?: Partial<FilterState>;
  } = {},
) {
  const reports = duplicateReports();
  const rules = emptyRules();
  const eventsAnalysis = analyzeEvents(reports, rules);
  const events = eventsAnalysis.events;
  const filterOptions = buildFilterOptions(events, rules, {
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
  });
  const filters = normalizeFilters(
    { month: null, currency: 'IDR', project: 'semua', ...options.filters },
    filterOptions,
  );
  return renderToStaticMarkup(
    <TransaksiView
      events={events}
      rules={rules}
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
      filters={filters}
      filterOptions={filterOptions}
      mode={options.mode ?? 'table'}
      sourceCount={options.decision?.hasReports === false ? 0 : reports.length}
      pendingReviewCount={eventsAnalysis.candidates.length}
      decision={options.decision}
      kindFilter={options.kindFilter ?? 'semua'}
      onFiltersChange={() => undefined}
      onClearProjectFilter={() => undefined}
      onSaveCategoryCorrection={async () => true}
      onRemoveCategoryCorrection={async () => true}
      onSaveMerchantRule={async () => true}
      onSaveProjectTag={async () => true}
    />,
  );
}

describe('Transaksi: mode Needs decision', () => {
  it('menampilkan tab utama dan sub-tab Pending/Decided dengan panel yang terhubung', () => {
    const reports = duplicateReports();
    const analysis = analyzeEvents(reports, emptyRules());
    const html = renderTransactions({
      mode: 'decisions',
      decision: {
        hasReports: true,
        eventsAnalysis: analysis,
        matchingAnalysis: undefined,
      },
    });

    expect(html).toContain('role="tablist" aria-label="Transaction views"');
    expect(html).toContain('id="transactions-mode-table"');
    expect(html).toContain('aria-controls="transactions-panel-table"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('Needs decision (1)');
    expect(html).toContain('role="tablist" aria-label="Decision views"');
    expect(html).toContain('Pending (1)');
    expect(html).toContain('Decided (0)');
    expect(html).toContain('id="transactions-panel-decision"');
    expect(html).toContain('role="tabpanel" aria-labelledby="transactions-mode-decision"');
    expect(html).toContain('role="tabpanel" aria-labelledby="review-tab-pending"');
    expect(html).not.toContain('sy-decision-note');
    expect(html).toContain('Possible duplicate transactions');
    expect(html).not.toContain('Showing 1-');
    expect(html).not.toContain('id="transactions-panel-table"');
    expect(html).not.toContain('class="filter-bar');
    expect(html).not.toContain('id="filter-month"');
    expect(html).not.toContain('id="filter-project"');
  });

  it('menyembunyikan seksi kosong, menampilkan empty state, dan menyediakan jalan kembali ke tabel', () => {
    const html = renderTransactions({
      mode: 'decisions',
      decision: { hasReports: true, eventsAnalysis: EMPTY_EVENTS },
    });

    expect(html).toContain('Pending (0)');
    expect(html).toContain('Decided (0)');
    expect(html).toContain('data-empty-state="nothing-to-review"');
    expect(html).toContain('Nothing needs decision');
    expect(html).toContain('Open Sources');
    expect(html).toContain('View all transactions');
    expect(html).not.toContain('Possible duplicate transactions');
    expect(html).not.toContain('GoPay and Gojek matches');
    expect(html).not.toContain('Transfers to review');
  });

  it('menampilkan state tanpa laporan, tanpa riwayat, dan peringatan penyimpanan sesi', () => {
    const html = renderTransactions({
      mode: 'decisions',
      decision: {
        hasReports: false,
        eventsAnalysis: EMPTY_EVENTS,
        storageStatus: 'unavailable',
        initialTab: 'resolved',
      },
    });

    expect(html).toContain('Browser storage is unavailable.');
    expect(html).toContain('Decisions and corrections last only until this page closes.');
    expect(html).toContain('No saved decisions yet');
    expect(html).toContain('Decisions you save will appear here and can be undone.');
    expect(html).toContain('Pending (0)');
    expect(html).toContain('Decided (0)');

    const pending = renderTransactions({
      mode: 'decisions',
      decision: {
        hasReports: false,
        eventsAnalysis: EMPTY_EVENTS,
        storageStatus: 'unavailable',
      },
    });
    expect(pending).toContain('No reports to review yet');
    expect(pending).toContain(
      'Import reports first to check possible duplicates, GoPay-Gojek matches, transfers, and untracked funds.',
    );
    expect(pending).toContain('Add a report');
    expect(pending).toContain('Browser storage is unavailable.');
  });

  it('menampilkan riwayat keputusan dan pesan error simpan di dalam mode keputusan', () => {
    const reports = duplicateReports();
    const initial = analyzeEvents(reports, emptyRules());
    const candidate = initial.candidates[0]!;
    const rules = withDedupeDecision(
      emptyRules(),
      candidate.id,
      'merge',
      '2026-12-22T03:00:00.000Z',
    );
    const merged = analyzeEvents(reports, rules);
    const resolvedHtml = renderTransactions({
      mode: 'decisions',
      decision: {
        hasReports: true,
        eventsAnalysis: merged,
        initialTab: 'resolved',
      },
    });
    expect(resolvedHtml).toContain('Decided (1)');
    expect(resolvedHtml).toContain('Duplicate');
    expect(resolvedHtml).toContain('Transactions merged. All source evidence is available.');
    expect(resolvedHtml).toContain('>Undo</button>');

    const errorHtml = renderTransactions({
      mode: 'decisions',
      decision: {
        hasReports: true,
        eventsAnalysis: initial,
        errors: {
          [candidate.id]: 'Decision not saved. Previous data is still in use. Try again.',
        },
      },
    });
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('Decision not saved. Previous data is still in use. Try again.');
    expect(errorHtml).toContain('>Merge</button>');
  });
});
