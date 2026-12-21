import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { analyzeEvents, withDedupeDecision, type AnalysisReport } from '../src/analysis/events';
import { money, type ImportResult, type Row, type Statement } from '../src/model';
import { emptyRules } from '../src/store';
import { DuplicateReviewCard } from '../src/review/DuplicateReviewCard';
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
    expect(html).not.toContain('Ringkasan bulanan');
    expect(html).not.toContain('Peta aliran dana');
    expect(html).not.toContain('>Transaksi<');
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
