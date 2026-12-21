import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { analyzeEvents, type AnalysisReport } from '../src/analysis/events';
import { analyzeMonthly, type MonthlySummaryVM } from '../src/analysis/monthly';
import { analyzeOwnership } from '../src/analysis/ownership';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';
import { AppNav } from '../src/ui/AppNav';
import { buildFilterOptions, normalizeFilters, type FilterState } from '../src/ui/filters';
import { RingkasanView } from '../src/views/RingkasanView';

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

function fixtureReports(): AnalysisReport[] {
  return [
    report('des', [
      row('2026-12-01', rp(8_000_000), 'GAJI SINTETIS', 'transfer'),
      row('2026-12-02', rp(50_000), 'BUNGA TABUNGAN', 'interest'),
      row('2026-12-03', -rp(10_000), 'BUNGA PINJAMAN', 'interest'),
      row('2026-12-04', -rp(2_500), 'BIAYA ADMINISTRASI', 'fee'),
      row('2026-12-06', -rp(45_000), 'KOPI PROYEK A', 'payment'),
      row('2026-12-07', -rp(25_000), 'KOPI PRIBADI', 'payment'),
      row('2026-12-10', -rp(500_000), 'TRANSFER KE REK-CONTOH-02 A/N REKENING B', 'transfer'),
      row('2026-12-15', -rp(200_000), 'TARIK TUNAI ATM', 'other'),
    ]),
    {
      key: 'usd',
      id: 'usd'.padEnd(64, '4').slice(0, 64),
      result: {
        fileName: 'contoh-usd.pdf',
        status: 'ok',
        statements: [
          statement(
            [
              {
                date: '2026-12-07',
                description: 'COFFEE SHOP CONTOH',
                kind: 'debit',
                entryType: 'payment',
                amount: money(-1250, 'USD'),
                pages: [1],
              },
            ],
            { currency: 'USD', account: 'Rekening USD Contoh' },
          ),
        ],
        warnings: [],
        pageCount: 2,
        fingerprint: 'usd'.padEnd(64, '4').slice(0, 64),
        pageFingerprints: ['1'.repeat(64)],
      },
    },
  ];
}

function buildSummary(
  filters: Partial<FilterState> = {},
  reports: AnalysisReport[] = fixtureReports(),
): {
  summary: MonthlySummaryVM;
  filters: FilterState;
  options: ReturnType<typeof buildFilterOptions>;
} {
  const rules: Rules = emptyRules();
  const events = analyzeEvents(reports, rules).events;
  const ownership = analyzeOwnership(events, rules);
  const options = buildFilterOptions(events, rules, ownership);
  const normalized = normalizeFilters(
    { month: '2026-12', currency: 'IDR', project: 'semua', ...filters },
    options,
  );
  const summary = analyzeMonthly({
    events,
    rules,
    ownership,
    reports,
    month: normalized.month ?? '2026-12',
    currency: normalized.currency,
    project: normalized.project,
  });
  return { summary, filters: normalized, options };
}

function renderRingkasan(
  filters: Partial<FilterState> = {},
  overrides: Partial<Parameters<typeof RingkasanView>[0]> = {},
) {
  const data = buildSummary(filters);
  return renderToStaticMarkup(
    <RingkasanView
      hasReports
      summary={data.summary}
      filters={data.filters}
      filterOptions={data.options}
      onFiltersChange={() => undefined}
      onClearProjectFilter={() => undefined}
      {...overrides}
    />,
  );
}

describe('Ringkasan bulanan #13: tampilan dan integrasi filter', () => {
  it('mengaktifkan tab Ringkasan bulanan di urutan pertama sebelum Peta, Tinjauan, dan Transaksi', () => {
    const html = renderToStaticMarkup(<AppNav view="ringkasan" pendingReview={0} />);
    expect(html).toContain('href="#/ringkasan"');
    expect(html).toContain('Ringkasan bulanan');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('href="#/peta"');
    expect(html).toContain('Peta aliran dana');
    expect(html.indexOf('Ringkasan bulanan')).toBeLessThan(html.indexOf('Peta aliran dana'));
    expect(html.indexOf('Peta aliran dana')).toBeLessThan(html.indexOf('Tinjauan'));
    expect(html.indexOf('Tinjauan')).toBeLessThan(html.indexOf('Transaksi'));
  });

  it('merender lima kartu, banner Hasil sementara, tautan Lihat transaksi, dan cakupan laporan', () => {
    const html = renderRingkasan();

    expect(html).toContain('RINGKASAN BULANAN');
    expect(html).toContain('Ringkasan bulanan');
    expect(html).toContain(
      'Pemasukan, Pengeluaran, Arus kas, dan Dana belum terlacak pada bulan ini.',
    );
    expect(html).toContain('Filter tampilan');
    expect(html).toContain('Desember 2026');
    expect(html).toContain('Hasil sementara');
    expect(html).toContain(
      '1 transfer keluar belum ditandai dan ditampilkan sebagai Perlu ditinjau di Arus kas.',
    );

    expect(html).toContain('>Pengeluaran<');
    expect(html).toContain('>Pemasukan<');
    expect(html).toContain('>Arus kas<');
    expect(html).toContain('>Bunga &amp; biaya<');
    expect(html).toContain('>Dana belum terlacak<');
    expect(html.match(/>Lihat transaksi</g)?.length).toBe(5);

    expect(html).toContain('Pengeluaran per kategori');
    expect(html).toContain('Makan &amp; minum');
    expect(html).toContain('Arus kas gabungan');
    expect(html).toContain('Arus kas per rekening');
    expect(html).toContain(
      'Transfer internal tidak dihitung sebagai uang masuk atau keluar di Arus kas gabungan.',
    );
    expect(html).toContain('Bunga dibayar');
    expect(html).toContain('Bunga diterima');
    expect(html).toContain('termasuk Bunga &amp; biaya');
    expect(html).toContain('Cakupan laporan');
    expect(html).toContain('Dihitung dari 1 laporan');
    expect(html).toContain('Buka Tinjauan');

    // Rp70.000,00 belanja + Rp10.000,00 bunga dibayar + Rp2.500,00 biaya admin
    expect(html).toContain('Rp82.500,00');
    // Pemasukan tidak memasukkan bunga diterima Rp50.000,00
    expect(html).toContain('Rp8.000.000,00');
    expect(html).toContain('href="#/transaksi"');
    expect(html).toContain('href="#/tinjauan"');
  });

  it('menampilkan chip Penanda proyek di kartu Pengeluaran dan catatan tidak terpengaruh di kartu lain', () => {
    const data = buildSummary();
    const events = analyzeEvents(fixtureReports(), emptyRules()).events;
    const tagged = events.find((event) => event.description === 'KOPI PROYEK A')!;
    const rules: Rules = {
      ...emptyRules(),
      projectTags: { [tagged.id]: 'Proyek Contoh A' },
      projectTagNames: ['Proyek Contoh A'],
    };
    const ownership = analyzeOwnership(events, rules);
    const options = buildFilterOptions(events, rules, ownership);
    const normalized = normalizeFilters(
      { month: '2026-12', currency: 'IDR', project: 'Proyek Contoh A' },
      options,
    );
    const summary = analyzeMonthly({
      events,
      rules,
      ownership,
      reports: fixtureReports(),
      month: '2026-12',
      currency: 'IDR',
      project: 'Proyek Contoh A',
    });
    expect(data.summary.expense.totalMinor).toBeGreaterThan(summary.expense.totalMinor);
    const html = renderToStaticMarkup(
      <RingkasanView
        hasReports
        summary={summary}
        filters={normalized}
        filterOptions={options}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('Penanda proyek: Proyek Contoh A');
    expect(html.match(/Tidak terpengaruh filter Penanda proyek/g)?.length).toBe(4);
    expect(html).toContain('Rp45.000,00');
    expect(html).toContain('Rp8.000.000,00');
    expect(html).toContain('Hapus filter Penanda proyek');
  });

  it('menampilkan empty state view-level saat belum ada laporan tanpa filter atau kartu kosong', () => {
    const data = buildSummary();
    const html = renderToStaticMarkup(
      <RingkasanView
        hasReports={false}
        summary={data.summary}
        filters={data.filters}
        filterOptions={data.options}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('Belum ada laporan untuk diringkas');
    expect(html).toContain(
      'Impor laporan keuangan lebih dulu agar Rekon bisa menghitung Pengeluaran dan Arus kas.',
    );
    expect(html).toContain('Tambah laporan');
    expect(html).not.toContain('Filter tampilan');
    expect(html).not.toContain('Arus kas gabungan');
  });

  it('menampilkan empty state dengan saran ganti bulan/mata uang saat bulan terpilih tidak punya data dan ada celah cakupan', () => {
    const reports = fixtureReports();
    const rules = emptyRules();
    const events = analyzeEvents(reports, rules).events;
    const ownership = analyzeOwnership(events, rules);
    const options = buildFilterOptions(events, rules, ownership);
    const normalized = normalizeFilters(
      { month: '2026-12', currency: 'IDR', project: 'semua' },
      options,
    );
    // Paksa bulan September yang tidak ada di data namun tetap dirender lewat summary kosong.
    const summary = analyzeMonthly({
      events,
      rules,
      ownership,
      reports,
      month: '2026-09',
      currency: 'IDR',
      project: 'semua',
    });
    const html = renderToStaticMarkup(
      <RingkasanView
        hasReports
        summary={summary}
        filters={{ ...normalized, month: '2026-09' }}
        filterOptions={{ ...options, months: [...options.months, '2026-09'].sort() }}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('Hasil sementara');
    expect(html).toContain(
      'Belum ada data laporan untuk sebagian atau seluruh bulan ini. Ringkasan hanya mencakup periode yang datanya tersedia.',
    );
    expect(html).toContain('Belum ada data untuk ditampilkan');
    expect(html).toContain('Tidak ada transaksi IDR pada September 2026.');
    expect(html).toContain('Pilih bulan lain');
    expect(html).toContain('Lihat mata uang lain');
    expect(html).not.toContain('Arus kas gabungan');
  });

  it('menampilkan kartu Pengeluaran kosong untuk filter Penanda proyek tanpa menyembunyikan kartu lain', () => {
    const events = analyzeEvents(fixtureReports(), emptyRules()).events;
    const rules: Rules = {
      ...emptyRules(),
      projectTagNames: ['Proyek Kosong'],
    };
    const ownership = analyzeOwnership(events, rules);
    const options = buildFilterOptions(events, rules, ownership);
    // Filter sesi bisa menunjuk tag yang belum dipakai transaksi; dropdown hanya memuat tag terpakai.
    const filterOptions = { ...options, projectTags: ['Proyek Kosong'] };
    const normalized = normalizeFilters(
      { month: '2026-12', currency: 'IDR', project: 'Proyek Kosong' },
      filterOptions,
    );
    const summary = analyzeMonthly({
      events,
      rules,
      ownership,
      reports: fixtureReports(),
      month: '2026-12',
      currency: 'IDR',
      project: 'Proyek Kosong',
    });
    const html = renderToStaticMarkup(
      <RingkasanView
        hasReports
        summary={summary}
        filters={normalized}
        filterOptions={filterOptions}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain(
      'Tidak ada Pengeluaran untuk Penanda proyek &quot;Proyek Kosong&quot; di bulan ini.',
    );
    expect(html).toContain('Hapus filter Penanda proyek');
    expect(html).toContain('Arus kas gabungan');
    expect(html).toContain('Rp8.000.000,00');
    expect(html).not.toContain('Belum ada data laporan untuk sebagian atau seluruh bulan ini.');
  });

  it('merender seluruh alasan Hasil sementara dari VM dan aksi yang sesuai', () => {
    const data = buildSummary();
    const summary: MonthlySummaryVM = {
      ...data.summary,
      provisionalReasons: [
        {
          kind: 'coverage-gap',
          message:
            'Belum ada data laporan untuk sebagian atau seluruh bulan ini. Ringkasan hanya mencakup periode yang datanya tersedia.',
          action: 'tambah-laporan',
        },
        {
          kind: 'balance-mismatch',
          message:
            'Saldo awal, uang masuk, dan uang keluar di salah satu laporan tidak sesuai dengan saldo akhirnya. Angka yang bermasalah belum masuk total terverifikasi.',
          action: 'lihat-laporan',
          reportFiles: ['contoh-selisih.pdf'],
        },
        {
          kind: 'billing-cutoff',
          message:
            'Tagihan kartu ini mencakup transaksi sampai 25 Des 2026. Belanja setelah tanggal itu mungkin belum tercakup dalam ringkasan.',
          action: 'lihat-laporan',
        },
        {
          kind: 'repayment-without-details',
          message:
            'Pelunasan kartu tercatat di Arus kas. Rincian kartu belum tersedia, sehingga tanggal dan nominal belanjanya belum bisa diperiksa.',
          action: 'lihat-laporan',
        },
        {
          kind: 'pending-transfers',
          message:
            '1 transfer keluar belum ditandai dan ditampilkan sebagai Perlu ditinjau di Arus kas.',
          action: 'buka-tinjauan',
        },
      ],
    };
    const html = renderToStaticMarkup(
      <RingkasanView
        hasReports
        summary={summary}
        filters={data.filters}
        filterOptions={data.options}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('Hasil sementara');
    expect(html).toContain('Tagihan kartu ini mencakup transaksi sampai 25 Des 2026.');
    expect(html).toContain('contoh-selisih.pdf');
    expect(html).toContain('Tambah laporan');
    expect(html).toContain('Lihat laporan sumber');
    expect(html).toContain('Buka Tinjauan');
    expect(html).toContain('Pelunasan kartu tercatat di Arus kas.');
  });
});
