import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { EstimatesSection, type ReportEntry } from '../src/App';
import {
  analyzeEvents,
  withDedupeDecision,
  type AnalysisReport,
  type EventsAnalysis,
} from '../src/analysis/events';
import {
  analyzeMatching,
  withMatchDecision,
  type MatchingAnalysis,
} from '../src/analysis/matching';
import { analyzeOwnership } from '../src/analysis/ownership';
import type { StorageStatus } from '../src/Data';
import { money, type ImportResult, type Row, type Statement } from '../src/model';
import { DuplicateReviewCard } from '../src/review/DuplicateReviewCard';
import { GoPayGojekReviewCard } from '../src/review/GoPayGojekReviewCard';
import { emptyRules } from '../src/store';
import { SinyalShell } from '../src/ui/SinyalShell';
import { TransaksiView } from '../src/views/TransaksiView';

function row(date: string, minor: number, description: string, pages = [1]): Row {
  return {
    date,
    description,
    kind: minor >= 0 ? 'credit' : 'debit',
    amount: money(minor),
    pages,
  };
}

function statement(rows: Row[]): Statement {
  return {
    provider: 'Bank Contoh',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    account: 'Rekening Contoh A',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows,
    warnings: [],
  };
}

function report(key: string, fileName: string, rows: Row[]): AnalysisReport {
  const result: ImportResult = {
    fileName,
    status: 'ok',
    statements: [statement(rows)],
    warnings: [],
    pageCount: 3,
    fingerprint: key.padEnd(64, 'b').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function duplicateReports(): AnalysisReport[] {
  return [
    report('kiri', 'contoh-mutasi-utama-des.pdf', [
      row('2026-12-12', -4_500_000, 'Kedai Contoh', [3]),
    ]),
    report('kanan', 'contoh-mutasi-tambahan-des.pdf', [
      row('2026-12-12', -4_500_000, 'Kedai Contoh', [1]),
    ]),
  ];
}

function goPayReport(description = 'PEMBAYARAN QRIS TOKO CONTOH'): AnalysisReport {
  const statement: Statement = {
    provider: 'GoPay',
    variant: 'dompet-digital',
    currency: 'IDR',
    account: 'GoPay Saldo',
    rows: [
      {
        date: '2026-12-12',
        time: '19:02',
        description,
        kind: 'debit',
        entryType: 'payment',
        paymentMethod: 'QRIS',
        amount: money(-7_850_000),
        pages: [4],
      },
    ],
    warnings: [],
  };
  const result: ImportResult = {
    fileName: 'contoh-dompet-des.pdf',
    status: 'ok',
    statements: [statement],
    warnings: [],
    pageCount: 5,
    fingerprint: 'e'.repeat(64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key: 'gopay', id: result.fingerprint ?? 'gopay', result };
}

function gojekOrderRow(overrides: Partial<Row> = {}): Row {
  return {
    date: '2026-12-12',
    time: '19:05',
    description: 'Toko Contoh',
    kind: 'debit',
    entryType: 'payment',
    service: 'GoFood',
    paymentMethod: 'GoPay',
    externalId: 'ORD-CONTOH-001',
    amount: money(-7_850_000),
    pages: [2],
    ...overrides,
  };
}

function gojekReport(rows: Row[] = [gojekOrderRow()]): AnalysisReport {
  const statement: Statement = {
    provider: 'Gojek',
    variant: 'riwayat-pesanan',
    currency: 'IDR',
    kind: 'estimate',
    rows,
    warnings: [],
  };
  const result: ImportResult = {
    fileName: 'contoh-riwayat-gojek-des.pdf',
    status: 'ok',
    statements: [statement],
    warnings: [],
    pageCount: 2,
    fingerprint: 'f'.repeat(64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key: 'gojek', id: result.fingerprint ?? 'gojek', result };
}

function matchingScenario(): {
  reports: AnalysisReport[];
  gopay: AnalysisReport;
  gojek: AnalysisReport;
} {
  const gopay = goPayReport('PEMBAYARAN QRIS KEDAI LAIN');
  const gojek = gojekReport();
  return { reports: [gopay, gojek], gopay, gojek };
}

function entryFor(reportData: AnalysisReport): ReportEntry {
  return {
    key: reportData.key,
    id: reportData.id,
    result: reportData.result,
    saveState: 'saved',
  };
}

function renderDecisions({
  hasReports,
  eventsAnalysis,
  matchingAnalysis,
  initialTab,
  errors,
  storageStatus,
  onOpenPage,
}: {
  hasReports: boolean;
  eventsAnalysis: EventsAnalysis;
  matchingAnalysis?: MatchingAnalysis;
  initialTab?: 'pending' | 'resolved';
  errors?: Record<string, string | undefined>;
  storageStatus?: StorageStatus;
  onOpenPage?: (reportKey: string, page: number) => void;
}) {
  const rules = emptyRules();
  const events = eventsAnalysis.events;
  return renderToStaticMarkup(
    <TransaksiView
      events={events}
      rules={rules}
      ownershipAnalysis={analyzeOwnership(events, rules)}
      filters={{ month: null, currency: 'IDR', project: 'semua' }}
      filterOptions={{ months: [], currencies: ['IDR'], projectTags: [] }}
      mode="decisions"
      pendingReviewCount={
        eventsAnalysis.candidates.length + (matchingAnalysis?.candidates.length ?? 0)
      }
      decision={{
        hasReports,
        eventsAnalysis,
        ...(matchingAnalysis ? { matchingAnalysis } : {}),
        ...(initialTab ? { initialTab } : {}),
        ...(errors ? { errors } : {}),
        ...(storageStatus ? { storageStatus } : {}),
        ...(onOpenPage ? { onOpenPage } : {}),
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

describe('Navigasi Wave 2 dan Tinjauan #9', () => {
  it('menampilkan badge tertunda di item Transactions pada shell Sinyal', () => {
    const html = renderToStaticMarkup(
      <SinyalShell
        view="transaksi"
        title="Transactions"
        headingId="transaksi-heading"
        pendingReview={2}
      >
        <p>Content</p>
      </SinyalShell>,
    );

    expect(html).toContain('aria-label="Primary navigation"');
    expect(html).toContain('href="reports"');
    expect(html).toContain('href="transactions"');
    expect(html).toContain('Reports');
    expect(html).not.toContain('class="sy-inbox-btn"');
    expect(html).toContain('aria-label="Transactions, 2 pending decisions"');
    expect(html).toContain('class="sy-nav-badge" aria-hidden="true">2</span>');
    expect(html).not.toContain('href="reviews"');
    expect(html).toContain('href="./"');
    expect(html).toContain('Home');
    expect(html).toContain('href="cashflow"');
    expect(html).toContain('Cashflow');
    expect(html).toContain('Transactions');
    const activeLinks = html.match(/aria-current="page"/g) ?? [];
    expect(activeLinks.length).toBeGreaterThanOrEqual(2);
  });

  it('menyembunyikan badge pada nol dan memakai 99+ dengan nama aksesibel jumlah sebenarnya', () => {
    const zero = renderToStaticMarkup(
      <SinyalShell
        view="transaksi"
        title="Transactions"
        headingId="transaksi-heading"
        pendingReview={0}
      >
        <p>Content</p>
      </SinyalShell>,
    );
    expect(zero).not.toContain('sy-nav-badge');
    expect(zero).not.toContain('pending decisions');
    expect(zero).toContain('aria-current="page"');

    const many = renderToStaticMarkup(
      <SinyalShell
        view="transaksi"
        title="Transactions"
        headingId="transaksi-heading"
        pendingReview={120}
      >
        <p>Content</p>
      </SinyalShell>,
    );
    expect(many.match(/class="sy-nav-badge" aria-hidden="true">99\+<\/span>/g)?.length).toBe(2);
    expect(many.match(/aria-label="Transactions, 120 pending decisions"/g)?.length).toBe(2);
    expect(many).toContain('aria-current="page"');
  });

  it('menampilkan empty state Needs decision tanpa laporan dan tetap menyediakan tautan impor', () => {
    const events = analyzeEvents([], emptyRules());
    const html = renderDecisions({ hasReports: false, eventsAnalysis: events });

    expect(html).toContain(
      'Every transaction Rekon counts, with source evidence and pending decisions you can resolve.',
    );
    expect(html).toContain('No reports to review yet');
    expect(html).toContain(
      'Import reports first to check possible duplicates, GoPay-Gojek matches, and transfers.',
    );
    expect(html).toContain('href="reports"');
    expect(html).toContain('Add a report');
    expect(html).toContain('role="tablist" aria-label="Decision views"');
  });

  it('merender kartu kandidat duplikat lengkap dengan perbandingan bukti dan tombol aksi', () => {
    const reports = duplicateReports();
    const analysis = analyzeEvents(reports, emptyRules());
    const candidate = analysis.candidates[0];
    expect(candidate).toBeDefined();

    const html = renderToStaticMarkup(
      <DuplicateReviewCard
        candidate={candidate!}
        onMerge={() => undefined}
        onSeparate={() => undefined}
      />,
    );

    expect(html).toContain('Possible duplicate transaction');
    expect(html).toContain('2 source evidence');
    expect(html).toContain('Is this the same transaction?');
    expect(html).toContain('Rp45.000,00');
    expect(html).toContain('12/12/2026');
    expect(html).toContain(
      'The date and amount match. Check the source evidence to confirm both records come from one transaction.',
    );
    expect(html).toContain('contoh-mutasi-utama-des.pdf');
    expect(html).toContain('contoh-mutasi-tambahan-des.pdf');
    expect(html).toContain('Rekening Contoh A');
    expect(html).toContain('Open page 3 of contoh-mutasi-utama-des.pdf');
    expect(html).toContain('Open page 1 of contoh-mutasi-tambahan-des.pdf');
    expect(html).toContain('>Merge</button>');
    expect(html).toContain('>Keep separate</button>');
    expect(html).not.toContain('>Hapus');
  });

  it('menampilkan antrean dan riwayat keputusan beserta Urungkan yang nonaktif saat bukti pembanding hilang', () => {
    const reports = duplicateReports();
    const initial = analyzeEvents(reports, emptyRules());
    const candidate = initial.candidates[0]!;
    const pendingHtml = renderDecisions({
      hasReports: true,
      eventsAnalysis: initial,
      onOpenPage: () => undefined,
    });

    expect(pendingHtml).toContain('Pending (1)');
    expect(pendingHtml).toContain('Decided (0)');
    expect(pendingHtml).toContain('Possible duplicate transactions');
    expect(pendingHtml).toContain('Is this the same transaction?');

    const rules = withDedupeDecision(
      emptyRules(),
      candidate.id,
      'merge',
      '2026-12-22T03:00:00.000Z',
    );
    const merged = analyzeEvents(reports, rules);
    const resolvedHtml = renderDecisions({
      hasReports: true,
      eventsAnalysis: merged,
      initialTab: 'resolved',
    });
    expect(resolvedHtml).toContain('Decided (1)');
    expect(resolvedHtml).toContain('Duplicate');
    expect(resolvedHtml).toContain('Transactions merged. All source evidence is available.');
    expect(resolvedHtml).toContain('>Undo</button>');
    expect(resolvedHtml).not.toContain('Apakah ini transaksi yang sama?');

    const afterDelete = analyzeEvents([reports[1]!], rules);
    const staleHtml = renderDecisions({
      hasReports: true,
      eventsAnalysis: afterDelete,
      initialTab: 'resolved',
    });
    expect(staleHtml).toContain('1 evidence remaining');
    expect(staleHtml).toMatch(/<button[^>]*disabled[^>]*>Undo<\/button>/);
    expect(staleHtml).toContain('Comparison evidence is no longer available.');
  });

  it('menyembunyikan keputusan yatim dari riwayat Tinjauan', () => {
    const reports = duplicateReports();
    const candidate = analyzeEvents(reports, emptyRules()).candidates[0]!;
    const rules = withDedupeDecision(
      emptyRules(),
      candidate.id,
      'merge',
      '2026-12-22T03:00:00.000Z',
    );
    const orphaned = analyzeEvents([], rules);
    const html = renderDecisions({ hasReports: false, eventsAnalysis: orphaned });
    expect(html).not.toContain('Decided (1)');
    expect(html).toContain('No reports to review yet');
  });

  it('menampilkan pesan error simpan di kartu tanpa menghilangkan tombol aksi', () => {
    const reports = duplicateReports();
    const analysis = analyzeEvents(reports, emptyRules());
    const html = renderDecisions({
      hasReports: true,
      eventsAnalysis: analysis,
      errors: {
        [analysis.candidates[0]?.id ?? '']:
          'Decision not saved. Previous data is still in use. Try again.',
      },
    });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Decision not saved. Previous data is still in use. Try again.');
    expect(html).toContain('>Merge</button>');
  });
});

describe('Pencocokan GoPay-Gojek #10', () => {
  it('merender kartu tinjauan pasangan dengan nominal GoPay, rincian Gojek, alasan, dan aksi', () => {
    const { reports } = matchingScenario();
    const candidate = analyzeMatching(reports, emptyRules()).candidates[0];
    expect(candidate).toBeDefined();

    const html = renderToStaticMarkup(
      <GoPayGojekReviewCard
        candidate={candidate!}
        onConfirm={() => undefined}
        onSeparate={() => undefined}
      />,
    );

    expect(html).toContain('GoPay and Gojek match');
    expect(html).toContain('Needs review');
    expect(html).toContain('Is this payment for this order?');
    expect(html).toContain('Rp78.500,00');
    expect(html).toContain('12/12/2026');
    expect(html).toContain(
      'This GoPay payment may relate to this Gojek order. Compare the date, time, amount, and merchant.',
    );
    expect(html).toContain('GoPay · amount source');
    expect(html).toContain('Gojek · details source');
    expect(html).toContain('contoh-dompet-des.pdf');
    expect(html).toContain('contoh-riwayat-gojek-des.pdf');
    expect(html).toContain('GoFood');
    expect(html).toContain('Toko Contoh');
    expect(html).toContain('ORD-CONTOH-001');
    expect(html).toContain('Payment amount from GoPay. Order details from Gojek.');
    expect(html).toContain('Same amount');
    expect(html).toContain('Same method');
    expect(html).toContain('Time difference 3 minutes');
    expect(html).toContain('>Confirm match</button>');
    expect(html).toContain('>Separate</button>');
    expect(html).toContain(
      'If separated, the Gojek order stays an estimate and does not add to Spending.',
    );
    expect(html).toContain('Open page 4 of contoh-dompet-des.pdf');
    expect(html).toContain('Open page 2 of contoh-riwayat-gojek-des.pdf');
  });

  it('menampilkan Waktu tidak tersedia saat selisih jam tidak dapat dihitung', () => {
    const gopay = goPayReport('PEMBAYARAN QRIS KEDAI LAIN');
    const gojek = gojekReport([gojekOrderRow({ time: undefined })]);
    const gopayRow = gopay.result.statements[0]?.rows[0];
    if (gopayRow) gopayRow.time = undefined;
    const candidate = analyzeMatching([gopay, gojek], emptyRules()).candidates[0]!;
    expect(candidate.reasons.timeDifferenceMinutes).toBeNull();

    const html = renderToStaticMarkup(
      <GoPayGojekReviewCard
        candidate={candidate}
        onConfirm={() => undefined}
        onSeparate={() => undefined}
      />,
    );
    expect(html).toContain('Time not available');
  });

  it('menampilkan seksi Pencocokan GoPay dan Gojek di Needs decision serta riwayat keputusan yang bisa diurungkan', () => {
    const { reports } = matchingScenario();
    const candidate = analyzeMatching(reports, emptyRules()).candidates[0]!;
    const pendingHtml = renderDecisions({
      hasReports: true,
      eventsAnalysis: analyzeEvents(reports, emptyRules()),
      matchingAnalysis: analyzeMatching(reports, emptyRules()),
    });
    expect(pendingHtml).toContain('Pending (1)');
    expect(pendingHtml).toContain('GoPay and Gojek matches');
    expect(pendingHtml).toContain('Is this payment for this order?');
    expect(pendingHtml).not.toContain('Possible duplicate transactions');

    const confirmedRules = withMatchDecision(
      emptyRules(),
      candidate.id,
      'confirmed',
      '2026-12-22T04:00:00.000Z',
    );
    const confirmed = analyzeMatching(reports, confirmedRules);
    const confirmedHtml = renderDecisions({
      hasReports: true,
      eventsAnalysis: analyzeEvents(reports, confirmedRules),
      matchingAnalysis: confirmed,
      initialTab: 'resolved',
    });
    expect(confirmedHtml).toContain('Decided (1)');
    expect(confirmedHtml).toContain('GoPay-Gojek');
    expect(confirmedHtml).toContain('GoFood · Toko Contoh · Rp78.500,00');
    expect(confirmedHtml).toContain('Payment and order matched. Spending is counted once.');
    expect(confirmedHtml).toContain('2 source evidence');
    expect(confirmedHtml).toContain('>Undo</button>');

    const separatedRules = withMatchDecision(
      emptyRules(),
      candidate.id,
      'separated',
      '2026-12-22T04:01:00.000Z',
    );
    const separated = analyzeMatching(reports, separatedRules);
    const separatedHtml = renderDecisions({
      hasReports: true,
      eventsAnalysis: analyzeEvents(reports, separatedRules),
      matchingAnalysis: separated,
      initialTab: 'resolved',
    });
    expect(separatedHtml).toContain('Payment and order separated.');
  });

  it('EstimatesSection menyembunyikan pesanan yang cocok, menandai yang dipisahkan, dan menampilkan ringkasan semua cocok', () => {
    const gopay = goPayReport();
    const gojekMatched = gojekReport([gojekOrderRow()]);
    const matching = analyzeMatching([gopay, gojekMatched], emptyRules());
    const allMatchedHtml = renderToStaticMarkup(
      <EstimatesSection entries={[entryFor(gojekMatched)]} matchingAnalysis={matching} />,
    );
    expect(allMatchedHtml).toContain(
      'All 1 orders in this file match a GoPay payment. Details are in Transactions.',
    );
    expect(allMatchedHtml).not.toContain('class="estimate-card"');
    expect(allMatchedHtml).not.toContain('ORD-CONTOH-001');

    const gojekMixed = gojekReport([
      gojekOrderRow(),
      gojekOrderRow({
        time: '20:00',
        service: 'GoRide',
        description: 'Perjalanan Lain',
        paymentMethod: 'Tunai',
        externalId: 'ORD-TUNAI-002',
        amount: money(-2_100_000),
      }),
    ]);
    const mixedMatching = analyzeMatching([gopay, gojekMixed], emptyRules());
    const mixedHtml = renderToStaticMarkup(
      <EstimatesSection entries={[entryFor(gojekMixed)]} matchingAnalysis={mixedMatching} />,
    );
    expect(mixedHtml).toContain('1 of 2 orders are still estimates');
    expect(mixedHtml).toContain('ORD-TUNAI-002');
    expect(mixedHtml).not.toContain('ORD-CONTOH-001');
    expect((mixedHtml.match(/<tbody>[\s\S]*?<tr>/g) ?? []).length).toBe(1);

    const ambiguousGopay = goPayReport('PEMBAYARAN QRIS KEDAI LAIN');
    const ambiguousGojek = gojekReport();
    const candidate = analyzeMatching([ambiguousGopay, ambiguousGojek], emptyRules())
      .candidates[0]!;
    const separatedMatching = analyzeMatching(
      [ambiguousGopay, ambiguousGojek],
      withMatchDecision(emptyRules(), candidate.id, 'separated', '2026-12-22T04:02:00.000Z'),
    );
    const separatedHtml = renderToStaticMarkup(
      <EstimatesSection
        entries={[entryFor(ambiguousGojek)]}
        matchingAnalysis={separatedMatching}
      />,
    );
    expect(separatedHtml).toContain('ORD-CONTOH-001');
    expect(separatedHtml).toContain('Flagged separately from the GoPay payment');
  });
});
