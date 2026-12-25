import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { analyzeEvents, type AnalysisReport } from '../src/analysis/events';
import { analyzeMatching } from '../src/analysis/matching';
import { analyzeOwnership, withTransferDecision } from '../src/analysis/ownership';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
} from '../src/model';
import { UntrackedReviewCard } from '../src/review/UntrackedReviewCard';
import { emptyRules } from '../src/store';
import { TransaksiView } from '../src/views/TransaksiView';

function row(date: string, minor: number, description: string, entryType: MutationEntryType): Row {
  return {
    date,
    description,
    kind: minor >= 0 ? 'credit' : 'debit',
    entryType,
    amount: money(minor),
    pages: [5],
  };
}

function report(key: string, rows: Row[]): AnalysisReport {
  const statement: Statement = {
    provider: 'BCA',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    account: 'Rekening Contoh A',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows,
    warnings: [],
  };
  const result: ImportResult = {
    fileName: 'contoh-mutasi-utama-des.pdf',
    status: 'ok',
    statements: [statement],
    warnings: [],
    pageCount: 5,
    fingerprint: key.padEnd(64, '3').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function untrackedReports(): AnalysisReport[] {
  return [
    report('sumber', [
      row('2026-12-09', -20_000_000, 'TARIK TUNAI ATM', 'other'),
      row('2026-12-09', -250_000, 'BIAYA ADMINISTRASI TARIK TUNAI', 'fee'),
      row('2026-12-11', -10_000_000, 'TOP UP GOPAY', 'topup'),
      row('2026-12-11', -250_000, 'BIAYA ADMINISTRASI TOP UP', 'fee'),
    ]),
  ];
}

function renderDecisions(
  reports: AnalysisReport[],
  ownership: ReturnType<typeof analyzeOwnership>,
  initialTab?: 'pending' | 'resolved',
) {
  const rules = emptyRules();
  const eventsAnalysis = analyzeEvents(reports, rules);
  const matchingAnalysis = analyzeMatching(reports, rules);
  return renderToStaticMarkup(
    <TransaksiView
      events={eventsAnalysis.events}
      rules={rules}
      ownershipAnalysis={ownership}
      filters={{ month: null, currency: 'IDR', project: 'semua' }}
      filterOptions={{ months: [], currencies: ['IDR'], projectTags: [] }}
      mode="decisions"
      pendingReviewCount={ownership.untrackedCandidates.length}
      decision={{
        hasReports: true,
        eventsAnalysis,
        matchingAnalysis,
        ownershipAnalysis: ownership,
        ...(initialTab ? { initialTab } : {}),
      }}
      onFiltersChange={() => undefined}
      onClearProjectFilter={() => undefined}
      onSaveCategoryCorrection={async () => true}
      onRemoveCategoryCorrection={async () => true}
      onSaveMerchantRule={async () => true}
      onSaveProjectTag={async () => true}
    />,
  );
}

describe('Resolusi Dana belum terlacak', () => {
  it('merender kartu penarikan tunai dan top-up dompet dengan pilihan yang tepat', () => {
    const events = analyzeEvents(untrackedReports(), emptyRules()).events;
    const ownership = analyzeOwnership(events, emptyRules());
    const cash = ownership.untrackedCandidates.find(
      (candidate) => candidate.kind === 'cash-withdrawal',
    )!;
    const topup = ownership.untrackedCandidates.find(
      (candidate) => candidate.kind === 'wallet-topup',
    )!;

    const cashHtml = renderToStaticMarkup(
      <UntrackedReviewCard candidate={cash} onDecide={() => undefined} />,
    );
    expect(cashHtml).toContain('Cash withdrawal');
    expect(cashHtml).toContain('TARIK TUNAI ATM');
    expect(cashHtml).toContain('Undecided');
    expect(cashHtml).toContain('Cash withdrawal or spending?');
    expect(cashHtml).toContain('Cash you take out may be spent later');
    expect(cashHtml).toMatch(
      /<button[^>]*class="sy-btn sy-btn--primary review-primary"[^>]*>Cash withdrawal<\/button>/,
    );
    expect(cashHtml).toContain('Cash on hand · not Spending');
    expect(cashHtml).not.toContain('Cash in hand');
    expect(cashHtml).toContain('>Spending</button>');
    expect(cashHtml).toContain('Counts as Spending');
    expect(cashHtml).toContain(
      'A matching credit in an imported report classifies this as an Internal transfer automatically.',
    );
    expect(cashHtml).toContain('Admin fee</strong> Rp2.500,00 still counts as Spending.');

    const topupHtml = renderToStaticMarkup(
      <UntrackedReviewCard candidate={topup} onDecide={() => undefined} />,
    );
    expect(topupHtml).toContain('Wallet top-up');
    expect(topupHtml).toContain('TOP UP GOPAY');
    expect(topupHtml).toContain('Your own wallet or spending?');
    expect(topupHtml).toMatch(
      /<button[^>]*class="sy-btn sy-btn--primary review-primary"[^>]*>My own wallet<\/button>/,
    );
    expect(topupHtml).toContain('Internal transfer · not Spending');
  });

  it('menampilkan bagian Untracked funds di Needs decision dan riwayat di Decided', () => {
    const reports = untrackedReports();
    const events = analyzeEvents(reports, emptyRules()).events;
    const initial = analyzeOwnership(events, emptyRules());
    const pendingHtml = renderDecisions(reports, initial);
    expect(pendingHtml).toContain('Pending (2)');
    expect(pendingHtml).toContain('Untracked funds');
    expect(pendingHtml).toContain('Cash withdrawal or spending?');
    expect(pendingHtml).toContain('Your own wallet or spending?');
    expect(
      pendingHtml.match(/class="review-card transfer-card untracked-card sy-panel"/g),
    ).toHaveLength(2);

    const cash = initial.untrackedCandidates.find(
      (candidate) => candidate.kind === 'cash-withdrawal',
    )!;
    const topup = initial.untrackedCandidates.find(
      (candidate) => candidate.kind === 'wallet-topup',
    )!;
    let rules = withTransferDecision(
      emptyRules(),
      cash.id,
      'withdrawal',
      '2026-12-22T06:40:00.000Z',
    );
    rules = withTransferDecision(rules, topup.id, 'internal-once', '2026-12-22T06:41:00.000Z');
    const decided = analyzeOwnership(events, rules);
    const resolvedHtml = renderDecisions(reports, decided, 'resolved');
    expect(resolvedHtml).toContain('Decided (2)');
    expect(resolvedHtml).toContain('Cash withdrawal · not Spending');
    expect(resolvedHtml).toContain('Internal transfer');
    expect(resolvedHtml).toContain('>Change marking</button>');
    expect(resolvedHtml).toContain('>Undo</button>');
  });

  it('menampilkan filter dan label Cash withdrawal di tabel transaksi', () => {
    const reports = untrackedReports();
    const events = analyzeEvents(reports, emptyRules()).events;
    const cash = events.find((event) => event.description === 'TARIK TUNAI ATM')!;
    const rules = withTransferDecision(
      emptyRules(),
      cash.id,
      'withdrawal',
      '2026-12-22T06:42:00.000Z',
    );
    const ownership = analyzeOwnership(events, rules);
    const html = renderToStaticMarkup(
      <TransaksiView
        events={events}
        rules={rules}
        ownershipAnalysis={ownership}
        filters={{ month: null, currency: 'IDR', project: 'semua' }}
        filterOptions={{ months: [], currencies: ['IDR'], projectTags: [] }}
        mode="table"
        kindFilter="penarikan-tunai"
        onKindFilterChange={() => undefined}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    expect(html).toContain('Cash withdrawal');
    expect(html).toContain('Cash withdrawals');
    expect(html).toContain('TARIK TUNAI ATM');
    expect(html).not.toContain('TOP UP GOPAY');
  });
});
