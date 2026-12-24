import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { analyzeEvents, type AnalysisReport } from '../src/analysis/events';
import { analyzeMatching, applyMatchesToEvents } from '../src/analysis/matching';
import {
  analyzeOwnership,
  withRememberedAccount,
  withTransferDecision,
} from '../src/analysis/ownership';
import { ForgetAccountDialog } from '../src/dialogs/ForgetAccountDialog';
import { RememberAccountDialog } from '../src/dialogs/RememberAccountDialog';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
} from '../src/model';
import { TransferReviewCard } from '../src/review/TransferReviewCard';
import { emptyRules } from '../src/store';
import { StoredRulesPanel } from '../src/views/StoredRulesPanel';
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
    fingerprint: key.padEnd(64, '2').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function transferReports(description = 'TRANSFER KE REKENING CONTOH B'): AnalysisReport[] {
  return [
    report('sumber', [
      row('2026-12-10', -50_000_000, description, 'transfer'),
      row('2026-12-10', -250_000, 'BIAYA ADMINISTRASI TRANSFER', 'fee'),
    ]),
  ];
}

function canonical(reports: AnalysisReport[]) {
  return applyMatchesToEvents(
    analyzeEvents(reports, emptyRules()).events,
    analyzeMatching(reports, emptyRules()),
  );
}

function renderTransferDecisions(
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
      pendingReviewCount={
        eventsAnalysis.candidates.length +
        matchingAnalysis.candidates.length +
        ownership.candidates.length
      }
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

describe('Transfer internal dan Dana belum terlacak #11', () => {
  it('merender kartu transfer dengan aksi lengkap, alasan Ingat nonaktif, dan blok biaya admin', () => {
    const reports = transferReports();
    const events = canonical(reports);
    const candidate = analyzeOwnership(events, emptyRules()).candidates[0]!;

    const html = renderToStaticMarkup(
      <TransferReviewCard
        candidate={candidate}
        onMarkOnce={() => undefined}
        onRemember={() => undefined}
        onNotInternal={() => undefined}
      />,
    );

    expect(html).toContain('Transfer to review');
    expect(html).toContain('Transfer to your own account?');
    expect(html).toContain('Rp500.000,00');
    expect(html).toContain('10/12/2026');
    expect(html).toContain(
      'The destination account statement has not been imported. If this destination is yours, mark it as an internal transfer.',
    );
    expect(html).toContain('BCA · Rekening Contoh A');
    expect(html).toContain('REKENING CONTOH B');
    expect(html).toContain('contoh-mutasi-utama-des.pdf');
    expect(html).toContain('Open page 5 of contoh-mutasi-utama-des.pdf');
    expect(html).toContain('>Mark once</button>');
    expect(html).toContain('>Remember destination</button>');
    expect(html).toContain('>Not an internal transfer</button>');
    expect(html).toContain('Mark only this transfer as an internal transfer.');
    expect(html).toContain(
      'The destination account identity cannot be confirmed yet. A similar name alone is not enough to remember this account.',
    );
    expect(html).toMatch(
      /<button[^>]*disabled[^>]*>Remember destination<\/button>|<button[^>]*disabled[^>]*aria-describedby="[^"]+"[^>]*>Remember destination<\/button>/,
    );
    expect(html).toContain(
      'The transfer amount does not add to combined Spending. Admin fees still count as Spending (Rp2.500,00).',
    );
  });

  it('mengaktifkan Ingat rekening tujuan hanya saat identitas pasti dan menampilkan Batal saat Ubah penandaan', () => {
    const reports = transferReports('TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B');
    const candidate = analyzeOwnership(canonical(reports), emptyRules()).candidates[0]!;
    const html = renderToStaticMarkup(
      <TransferReviewCard
        candidate={candidate}
        editing
        onMarkOnce={() => undefined}
        onRemember={() => undefined}
        onNotInternal={() => undefined}
        onCancelEdit={() => undefined}
      />,
    );
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Remember destination<\/button>/);
    expect(html).toContain(
      'Mark this transfer as an internal transfer and remember the destination as yours in this browser.',
    );
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('REK-CONTOH-02');
  });

  it('merender dialog Ingat dan Lupakan rekening dengan copy serta jumlah yang benar', () => {
    const candidate = analyzeOwnership(
      canonical(transferReports('TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B')),
      emptyRules(),
    ).candidates[0]!;
    const remember = renderToStaticMarkup(
      <RememberAccountDialog
        open
        candidate={candidate}
        pendingCount={2}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(remember).toContain('Remember this destination account?');
    expect(remember).toContain('REK-CONTOH-02');
    expect(remember).toContain('Source ID REK-CONTOH-02');
    expect(remember).toContain(
      'This transfer and other transfers to the same account will be treated as internal transfers. This rule is saved in this browser and can be forgotten in Reports.',
    );
    expect(remember).toContain('2 other undecided transfers will move with it.');
    expect(remember).toContain('>Cancel</button>');
    expect(remember).toContain('>Remember account</button>');

    const rememberZero = renderToStaticMarkup(
      <RememberAccountDialog
        open
        candidate={candidate}
        pendingCount={0}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(rememberZero).toContain('No other transfers to this account in the current data.');

    const forget = renderToStaticMarkup(
      <ForgetAccountDialog
        open
        accountLabel="REK-CONTOH-02 A/N REKENING CONTOH B"
        affectedCount={3}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(forget).toContain('Forget this destination account?');
    expect(forget).toContain(
      '3 transfers following this rule will need review again. One-time Internal transfer markings on other transfers stay unchanged.',
    );
    expect(forget).toContain('>Forget account</button>');

    const forgetZero = renderToStaticMarkup(
      <ForgetAccountDialog
        open
        accountLabel="REK-CONTOH-02 A/N REKENING CONTOH B"
        affectedCount={0}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(forgetZero).toContain(
      'This account rule will be removed. No transfers depend on it right now.',
    );
  });

  it('menampilkan seksi Transfer dan riwayat Ubah penandaan/Urungkan di Needs decision', () => {
    const reports = transferReports();
    const events = canonical(reports);
    const ownership = analyzeOwnership(events, emptyRules());
    const pendingHtml = renderTransferDecisions(reports, ownership);
    expect(pendingHtml).toContain('Pending (1)');
    expect(pendingHtml).toContain('Transfers to review');
    expect(pendingHtml).toContain('Transfer to your own account?');

    const candidate = ownership.candidates[0]!;
    const rules = withTransferDecision(
      emptyRules(),
      candidate.id,
      'internal-once',
      '2026-12-22T07:00:00.000Z',
    );
    const decidedOwnership = analyzeOwnership(events, rules);
    const resolvedHtml = renderTransferDecisions(reports, decidedOwnership, 'resolved');
    expect(resolvedHtml).toContain('Decided (1)');
    expect(resolvedHtml).toContain('Internal transfer');
    expect(resolvedHtml).toContain('Internal transfer once');
    expect(resolvedHtml).toContain('>Change marking</button>');
    expect(resolvedHtml).toContain('>Undo</button>');
  });

  it('menampilkan rekening diingat di panel Aturan tersimpan dan riwayat transfer remembered', () => {
    const reports = transferReports('TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B');
    const events = canonical(reports);
    const candidate = analyzeOwnership(events, emptyRules()).candidates[0]!;
    const rules = withRememberedAccount(emptyRules(), candidate, '2026-12-22T07:01:00.000Z');
    const ownership = analyzeOwnership(events, rules);

    const panel = renderToStaticMarkup(
      <StoredRulesPanel
        rules={rules}
        ownershipAnalysis={ownership}
        canonicalEvents={events}
        onForgetAccount={() => undefined}
      />,
    );
    expect(panel).toContain('Saved rules');
    expect(panel).toContain('Remembered destination accounts (1)');
    expect(panel).toContain('REK-CONTOH-02');
    expect(panel).toContain('>Forget</button>');

    const emptyPanel = renderToStaticMarkup(
      <StoredRulesPanel
        rules={emptyRules()}
        ownershipAnalysis={analyzeOwnership(events, emptyRules())}
        canonicalEvents={events}
        onForgetAccount={() => undefined}
      />,
    );
    expect(emptyPanel).toContain('No remembered destination accounts yet.');

    const resolvedHtml = renderTransferDecisions(reports, ownership, 'resolved');
    expect(resolvedHtml).toContain('Internal transfer · account remembered');
    expect(resolvedHtml).toContain('>Change marking</button>');
  });
});
