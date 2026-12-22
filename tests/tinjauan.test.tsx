import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { EstimatesSection, type ReportEntry } from '../src/App';
import { analyzeEvents, withDedupeDecision, type AnalysisReport } from '../src/analysis/events';
import { analyzeMatching, withMatchDecision } from '../src/analysis/matching';
import { money, type ImportResult, type Row, type Statement } from '../src/model';
import { DuplicateReviewCard } from '../src/review/DuplicateReviewCard';
import { GoPayGojekReviewCard } from '../src/review/GoPayGojekReviewCard';
import { emptyRules } from '../src/store';
import { AppNav } from '../src/ui/AppNav';
import { TinjauanView } from '../src/views/TinjauanView';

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

describe('Navigasi Wave 2 dan Tinjauan #9', () => {
  it('menampilkan tab Laporan & data dan Tinjauan dengan badge tertunda yang bisa diakses', () => {
    const html = renderToStaticMarkup(<AppNav view="laporan" pendingReview={2} />);

    expect(html).toContain('aria-label="Navigasi utama"');
    expect(html).toContain('href="#/laporan"');
    expect(html).toContain('href="#/tinjauan"');
    expect(html).toContain('Laporan &amp; data');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Tinjauan, 2 perlu ditinjau"');
    expect(html).toContain('class="nav-badge"');
    expect(html).toContain('href="#/ringkasan"');
    expect(html).toContain('Ringkasan bulanan');
    expect(html).toContain('href="#/peta"');
    expect(html).toContain('Peta aliran dana');
    expect(html).toContain('href="#/transaksi"');
    expect(html).toContain('Transaksi');
  });

  it('menampilkan empty state Tinjauan tanpa laporan dan tetap menyediakan tautan impor', () => {
    const events = analyzeEvents([], emptyRules());
    const html = renderToStaticMarkup(<TinjauanView hasReports={false} eventsAnalysis={events} />);

    expect(html).toContain('Tinjauan');
    expect(html).toContain('Belum ada laporan untuk ditinjau');
    expect(html).toContain(
      'Impor laporan keuangan lebih dulu untuk mulai memeriksa kandidat duplikat, pasangan GoPay-Gojek, dan transfer.',
    );
    expect(html).toContain('href="#/laporan"');
    expect(html).toContain('Tambah laporan');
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

    expect(html).toContain('Kemungkinan transaksi yang sama');
    expect(html).toContain('2 bukti sumber');
    expect(html).toContain('Apakah ini transaksi yang sama?');
    expect(html).toContain('Rp45.000,00');
    expect(html).toContain('12/12/2026');
    expect(html).toContain(
      'Tanggal dan nominalnya sama. Periksa bukti sumber untuk memastikan apakah kedua catatan ini berasal dari satu transaksi.',
    );
    expect(html).toContain('contoh-mutasi-utama-des.pdf');
    expect(html).toContain('contoh-mutasi-tambahan-des.pdf');
    expect(html).toContain('Rekening Contoh A');
    expect(html).toContain('Buka halaman 3 dari contoh-mutasi-utama-des.pdf');
    expect(html).toContain('Buka halaman 1 dari contoh-mutasi-tambahan-des.pdf');
    expect(html).toContain('>Gabungkan</button>');
    expect(html).toContain('>Tetap terpisah</button>');
    expect(html).not.toContain('>Hapus');
  });

  it('menampilkan antrean dan riwayat keputusan beserta Urungkan yang nonaktif saat bukti pembanding hilang', () => {
    const reports = duplicateReports();
    const initial = analyzeEvents(reports, emptyRules());
    const candidate = initial.candidates[0]!;
    const pendingHtml = renderToStaticMarkup(
      <TinjauanView hasReports eventsAnalysis={initial} onOpenPage={() => undefined} />,
    );

    expect(pendingHtml).toContain('Perlu ditinjau (1)');
    expect(pendingHtml).toContain('Sudah diputuskan (0)');
    expect(pendingHtml).toContain('Kemungkinan transaksi yang sama');
    expect(pendingHtml).toContain('Apakah ini transaksi yang sama?');

    const rules = withDedupeDecision(
      emptyRules(),
      candidate.id,
      'merge',
      '2026-12-22T03:00:00.000Z',
    );
    const merged = analyzeEvents(reports, rules);
    const resolvedHtml = renderToStaticMarkup(
      <TinjauanView hasReports eventsAnalysis={merged} initialTab="resolved" />,
    );
    expect(resolvedHtml).toContain('Sudah diputuskan (1)');
    expect(resolvedHtml).toContain('Duplikat');
    expect(resolvedHtml).toContain('Transaksi digabungkan. Semua bukti sumber tersedia.');
    expect(resolvedHtml).toContain('>Urungkan</button>');
    expect(resolvedHtml).not.toContain('Apakah ini transaksi yang sama?');

    const afterDelete = analyzeEvents([reports[1]!], rules);
    const staleHtml = renderToStaticMarkup(
      <TinjauanView hasReports eventsAnalysis={afterDelete} initialTab="resolved" />,
    );
    expect(staleHtml).toContain('1 bukti tersisa');
    expect(staleHtml).toMatch(/<button[^>]*disabled[^>]*>Urungkan<\/button>/);
    expect(staleHtml).toContain('Bukti pembanding sudah tidak tersedia.');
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
    const html = renderToStaticMarkup(
      <TinjauanView hasReports={false} eventsAnalysis={orphaned} />,
    );
    expect(html).not.toContain('Sudah diputuskan (1)');
    expect(html).toContain('Belum ada laporan untuk ditinjau');
  });

  it('menampilkan pesan error simpan di kartu tanpa menghilangkan tombol aksi', () => {
    const reports = duplicateReports();
    const analysis = analyzeEvents(reports, emptyRules());
    const html = renderToStaticMarkup(
      <TinjauanView
        hasReports
        eventsAnalysis={analysis}
        errors={{
          [analysis.candidates[0]?.id ?? '']:
            'Keputusan belum tersimpan. Data lama tetap dipakai. Coba lagi.',
        }}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Keputusan belum tersimpan. Data lama tetap dipakai. Coba lagi.');
    expect(html).toContain('>Gabungkan</button>');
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

    expect(html).toContain('Pencocokan GoPay dan Gojek');
    expect(html).toContain('Perlu ditinjau');
    expect(html).toContain('Apakah pembayaran ini untuk pesanan ini?');
    expect(html).toContain('Rp78.500,00');
    expect(html).toContain('12/12/2026');
    expect(html).toContain(
      'Pembayaran GoPay ini mungkin terkait dengan pesanan Gojek ini. Bandingkan tanggal, jam, nominal, dan merchant yang tercantum.',
    );
    expect(html).toContain('GoPay · sumber nominal');
    expect(html).toContain('Gojek · sumber rincian');
    expect(html).toContain('contoh-dompet-des.pdf');
    expect(html).toContain('contoh-riwayat-gojek-des.pdf');
    expect(html).toContain('GoFood');
    expect(html).toContain('Toko Contoh');
    expect(html).toContain('ORD-CONTOH-001');
    expect(html).toContain('Nominal pembayaran dari GoPay. Rincian pesanan dari Gojek.');
    expect(html).toContain('Nominal sama');
    expect(html).toContain('Metode sama');
    expect(html).toContain('Selisih waktu 3 menit');
    expect(html).toContain('>Konfirmasi pasangan</button>');
    expect(html).toContain('>Pisahkan</button>');
    expect(html).toContain(
      'Bila dipisahkan, pesanan Gojek tetap perkiraan dan tidak menambah Pengeluaran.',
    );
    expect(html).toContain('Buka halaman 4 dari contoh-dompet-des.pdf');
    expect(html).toContain('Buka halaman 2 dari contoh-riwayat-gojek-des.pdf');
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
    expect(html).toContain('Waktu tidak tersedia');
  });

  it('menampilkan seksi Pencocokan GoPay dan Gojek di Tinjauan serta riwayat keputusan yang bisa diurungkan', () => {
    const { reports } = matchingScenario();
    const candidate = analyzeMatching(reports, emptyRules()).candidates[0]!;
    const pendingHtml = renderToStaticMarkup(
      <TinjauanView
        hasReports
        eventsAnalysis={analyzeEvents(reports, emptyRules())}
        matchingAnalysis={analyzeMatching(reports, emptyRules())}
      />,
    );
    expect(pendingHtml).toContain('Perlu ditinjau (1)');
    expect(pendingHtml).toContain('Pencocokan GoPay dan Gojek');
    expect(pendingHtml).toContain('Apakah pembayaran ini untuk pesanan ini?');
    expect(pendingHtml).not.toContain('Kemungkinan transaksi yang sama');

    const confirmedRules = withMatchDecision(
      emptyRules(),
      candidate.id,
      'confirmed',
      '2026-12-22T04:00:00.000Z',
    );
    const confirmed = analyzeMatching(reports, confirmedRules);
    const confirmedHtml = renderToStaticMarkup(
      <TinjauanView
        hasReports
        eventsAnalysis={analyzeEvents(reports, confirmedRules)}
        matchingAnalysis={confirmed}
        initialTab="resolved"
      />,
    );
    expect(confirmedHtml).toContain('Sudah diputuskan (1)');
    expect(confirmedHtml).toContain('GoPay-Gojek');
    expect(confirmedHtml).toContain('GoFood · Toko Contoh · Rp78.500,00');
    expect(confirmedHtml).toContain(
      'Pembayaran dan pesanan sudah dicocokkan. Pengeluaran dihitung sekali.',
    );
    expect(confirmedHtml).toContain('2 bukti sumber');
    expect(confirmedHtml).toContain('>Urungkan</button>');

    const separatedRules = withMatchDecision(
      emptyRules(),
      candidate.id,
      'separated',
      '2026-12-22T04:01:00.000Z',
    );
    const separated = analyzeMatching(reports, separatedRules);
    const separatedHtml = renderToStaticMarkup(
      <TinjauanView
        hasReports
        eventsAnalysis={analyzeEvents(reports, separatedRules)}
        matchingAnalysis={separated}
        initialTab="resolved"
      />,
    );
    expect(separatedHtml).toContain('Pembayaran dan pesanan sudah dipisahkan.');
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
