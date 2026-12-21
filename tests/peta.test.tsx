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
import { AppNav } from '../src/ui/AppNav';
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

describe('Peta aliran dana #14: navigasi, tampilan, dan drawer', () => {
  it('menampilkan lima tab final dalam urutan yang benar dengan Peta aliran dana aktif', () => {
    const html = renderToStaticMarkup(<AppNav view="peta" pendingReview={1} />);
    expect(html).toContain('href="#/peta"');
    expect(html).toContain('aria-current="page"');
    const labels = [
      'Ringkasan bulanan',
      'Peta aliran dana',
      'Tinjauan',
      'Transaksi',
      'Laporan &amp; data',
    ];
    const positions = labels.map((label) => html.indexOf(label));
    expect(positions.every((pos) => pos >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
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
    expect(noReports).toContain('Belum ada aliran dana untuk ditampilkan');
    expect(noReports).toContain(
      'Impor laporan lebih dulu agar Rekon bisa memetakan perpindahan dana.',
    );
    expect(noReports).toContain('Tambah laporan');
    expect(noReports).not.toContain('Filter tampilan');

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
      'Pesanan Gojek tanpa bukti pembayaran belum bisa digambar di Peta aliran dana.',
    );
    expect(onlyEstimates).toContain('Lihat perkiraan di Laporan &amp; data');
  });

  it('merender header, filter bersama, metrik, SVG tiga kolom, legenda, dan Daftar jalur', () => {
    const data = buildPeta();
    const expenseLink = data.map.links.find((link) => link.kind === 'expense')!;
    const html = renderPeta({ selectedLinkId: expenseLink.id });

    expect(html).toContain('PETA ALIRAN DANA');
    expect(html).toContain('Peta aliran dana');
    expect(html).toContain('Pilih jalur untuk melihat transaksi dan bukti sumbernya.');
    expect(html).toContain('Filter tampilan');
    expect(html).toContain('Rp78.500,00');
    expect(html).toContain('Transfer internal Rp450.000,00 (tidak menambah Pengeluaran)');
    expect(html).toContain(
      'Jalur Transfer internal menunjukkan uang yang berpindah antar rekening atau dompet sendiri. Nominal transfer tidak menambah Pengeluaran gabungan.',
    );
    expect(html).toContain('SUMBER LUAR');
    expect(html).toContain('REKENING &amp; DOMPET');
    expect(html).toContain('TUJUAN');
    expect(html).toContain('Makan &amp; minum');
    expect(html).toContain('Dompet Contoh');
    expect(html).toContain('Dana bercampur');
    expect(html).toContain(
      'Dana dari beberapa sumber bercampur di rekening ini. Bukti yang tersedia belum cukup untuk menentukan asal dana pembelian tertentu.',
    );
    expect(html).toContain('Daftar jalur');
    expect(html).toContain('aria-label="Dompet Contoh ke Makan &amp; minum"');
    expect(html).toContain('class="flow-drawer"');
    expect(html).toContain('BUKTI SUMBER JALUR');
    expect(html).toContain('Transaksi pada jalur ini (1)');
    expect(html).toContain('contoh-dompet-desember.pdf');
    expect(html).toContain('Buka halaman 4 dari contoh-dompet-desember.pdf');
  });

  it('membuka drawer bukti sumber jalur dengan nama berkas, halaman, dan tombol ke PdfSourceDialogs', () => {
    const data = buildPeta();
    const expense = data.map.links.find((link) => link.kind === 'expense')!;
    const html = renderToStaticMarkup(
      <FlowDrawer
        link={expense}
        fromLabel="Dompet Contoh"
        toLabel="Makan & minum"
        onClose={() => undefined}
        onOpenPage={() => undefined}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Tutup detail jalur"');
    expect(html).toContain('BUKTI SUMBER JALUR');
    expect(html).toContain('Dompet Contoh ke Makan &amp; minum');
    expect(html).toContain('Rp78.500,00');
    expect(html).toContain('Pengeluaran');
    expect(html).toContain('1 transaksi');
    expect(html).toContain('Dana bercampur');
    expect(html).toContain(
      'Dana dari beberapa sumber bercampur di rekening ini. Bukti yang tersedia belum cukup untuk menentukan asal dana pembelian tertentu.',
    );
    expect(html).toContain('Konteks:');
    expect(html).toContain('Transaksi pada jalur ini (1)');
    expect(html).toContain('Bukti sumber');
    expect(html).toContain('contoh-dompet-desember.pdf');
    expect(html).toContain('Halaman 4');
    expect(html).toContain('aria-label="Buka halaman 4 dari contoh-dompet-desember.pdf"');
    expect(html).toContain('Tutup');
    expect(html).toContain(
      'Jalur ini menunjukkan belanja dari rekening/dompet ini ke tujuan tersebut. Nominal dihitung sekali dalam Pengeluaran.',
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
    expect(html).toContain('Transfer internal');
    expect(html).toContain('Tidak menambah Pengeluaran');
    expect(html).toContain('3 transaksi');
    expect(html).toContain('Keluar dari Rekening Contoh A');
    expect(html).toContain('Masuk ke Dompet Contoh');
    expect(html).toContain('contoh-bank-desember.pdf');
    expect(html).toContain('contoh-dompet-desember.pdf');
    expect(html).toContain('Halaman 1');
    expect(html).toContain('Halaman 4');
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
    expect(svg).toContain('aria-label="Dompet Contoh ke Makan &amp; minum');
    expect(svg).toContain('Dana bercampur');
    expect(svg).toContain('flow-mixed');

    const list = renderToStaticMarkup(
      <FlowList map={data.map} selectedLinkId={expense.id} onSelectLink={() => undefined} />,
    );
    expect(list).toContain('Daftar jalur');
    expect(list).toContain('aria-label="Dompet Contoh ke Makan &amp; minum"');
    expect(list).toContain('Transfer internal Rp450.000,00');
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
    expect(html).toContain('Tidak ada aliran dana untuk filter ini.');
    expect(html).toContain('Ubah bulan, mata uang, atau Penanda proyek.');
    expect(html).toContain('Hapus filter Penanda proyek');
  });

  it('menandai jalur perlu ditinjau dengan catatan ketidakpastian dan tombol Buka transfer di Tinjauan', () => {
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
        toLabel="Perlu ditinjau"
        onClose={() => undefined}
        onOpenReview={() => undefined}
      />,
    );
    expect(html).toContain('Perlu ditinjau');
    expect(html).toContain('Buka transfer di Tinjauan');
    expect(html).toContain('Perlu ditinjau');
  });
});
