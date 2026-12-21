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
import { TinjauanView } from '../src/views/TinjauanView';
import { StoredRulesPanel } from '../src/views/StoredRulesPanel';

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

    expect(html).toContain('Transfer yang perlu ditinjau');
    expect(html).toContain('Transfer ke rekening sendiri?');
    expect(html).toContain('Rp500.000,00');
    expect(html).toContain('10/12/2026');
    expect(html).toContain(
      'Laporan rekening tujuan belum diimpor. Jika tujuan transfer ini milik Anda, tandai sebagai Transfer internal.',
    );
    expect(html).toContain('BCA · Rekening Contoh A');
    expect(html).toContain('REKENING CONTOH B');
    expect(html).toContain('contoh-mutasi-utama-des.pdf');
    expect(html).toContain('Buka halaman 5 dari contoh-mutasi-utama-des.pdf');
    expect(html).toContain('>Tandai sekali</button>');
    expect(html).toContain('>Ingat rekening tujuan</button>');
    expect(html).toContain('>Bukan transfer internal</button>');
    expect(html).toContain('Tandai transfer ini saja sebagai Transfer internal.');
    expect(html).toContain(
      'Identitas rekening tujuan belum bisa dipastikan. Kemiripan nama saja belum cukup untuk mengingat rekening ini.',
    );
    expect(html).toMatch(
      /<button[^>]*disabled[^>]*>Ingat rekening tujuan<\/button>|<button[^>]*disabled[^>]*aria-describedby="[^"]+"[^>]*>Ingat rekening tujuan<\/button>/,
    );
    expect(html).toContain(
      'Nominal transfer tidak menambah Pengeluaran gabungan. Biaya admin tetap dihitung sebagai Pengeluaran (Rp2.500,00).',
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
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Ingat rekening tujuan<\/button>/);
    expect(html).toContain(
      'Tandai transfer ini sebagai Transfer internal dan ingat rekening tujuan sebagai milik Anda di browser ini.',
    );
    expect(html).toContain('>Batal</button>');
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
    expect(remember).toContain('Ingat rekening tujuan ini?');
    expect(remember).toContain('REK-CONTOH-02');
    expect(remember).toContain('ID sumber REK-CONTOH-02');
    expect(remember).toContain(
      'Transfer ini dan transfer lain ke rekening yang sama akan dianggap sebagai Transfer internal. Aturan ini tersimpan di browser ini dan bisa dilupakan di Laporan &amp; data.',
    );
    expect(remember).toContain('2 transfer lain yang belum diputuskan akan ikut dipindahkan.');
    expect(remember).toContain('>Batal</button>');
    expect(remember).toContain('>Ingat rekening</button>');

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
    expect(rememberZero).toContain('Belum ada transfer lain ke rekening ini di data saat ini.');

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
    expect(forget).toContain('Lupakan rekening tujuan ini?');
    expect(forget).toContain(
      '3 transfer yang mengikuti aturan ini akan kembali perlu ditinjau. Tanda Transfer internal sekali pada transfer lain tidak berubah.',
    );
    expect(forget).toContain('>Lupakan rekening</button>');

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
      'Aturan rekening ini akan dihapus. Belum ada transfer yang bergantung padanya saat ini.',
    );
  });

  it('menampilkan seksi Transfer dan riwayat Ubah penandaan/Urungkan di Tinjauan', () => {
    const reports = transferReports();
    const events = canonical(reports);
    const ownership = analyzeOwnership(events, emptyRules());
    const pendingHtml = renderToStaticMarkup(
      <TinjauanView
        hasReports
        eventsAnalysis={analyzeEvents(reports, emptyRules())}
        matchingAnalysis={analyzeMatching(reports, emptyRules())}
        ownershipAnalysis={ownership}
      />,
    );
    expect(pendingHtml).toContain('Perlu ditinjau (1)');
    expect(pendingHtml).toContain('Transfer yang perlu ditinjau');
    expect(pendingHtml).toContain('Transfer ke rekening sendiri?');

    const candidate = ownership.candidates[0]!;
    const rules = withTransferDecision(
      emptyRules(),
      candidate.id,
      'internal-once',
      '2026-12-22T07:00:00.000Z',
    );
    const decidedOwnership = analyzeOwnership(events, rules);
    const resolvedHtml = renderToStaticMarkup(
      <TinjauanView
        hasReports
        eventsAnalysis={analyzeEvents(reports, emptyRules())}
        matchingAnalysis={analyzeMatching(reports, emptyRules())}
        ownershipAnalysis={decidedOwnership}
        initialTab="resolved"
      />,
    );
    expect(resolvedHtml).toContain('Sudah diputuskan (1)');
    expect(resolvedHtml).toContain('Transfer internal');
    expect(resolvedHtml).toContain('Transfer internal sekali');
    expect(resolvedHtml).toContain('>Ubah penandaan</button>');
    expect(resolvedHtml).toContain('>Urungkan</button>');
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
    expect(panel).toContain('Aturan tersimpan');
    expect(panel).toContain('Rekening tujuan yang diingat (1)');
    expect(panel).toContain('REK-CONTOH-02');
    expect(panel).toContain('>Lupakan</button>');

    const emptyPanel = renderToStaticMarkup(
      <StoredRulesPanel
        rules={emptyRules()}
        ownershipAnalysis={analyzeOwnership(events, emptyRules())}
        canonicalEvents={events}
        onForgetAccount={() => undefined}
      />,
    );
    expect(emptyPanel).toContain('Belum ada rekening tujuan yang diingat.');

    const resolvedHtml = renderToStaticMarkup(
      <TinjauanView
        hasReports
        eventsAnalysis={analyzeEvents(reports, emptyRules())}
        matchingAnalysis={analyzeMatching(reports, emptyRules())}
        ownershipAnalysis={ownership}
        initialTab="resolved"
      />,
    );
    expect(resolvedHtml).toContain('Transfer internal · rekening diingat');
    expect(resolvedHtml).toContain('>Ubah penandaan</button>');
  });
});
