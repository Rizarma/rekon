import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  BUILT_IN_CATEGORIES,
  resolveCategory,
  type CategoryResolution,
} from '../src/analysis/categories';
import { analyzeEvents, type AnalysisReport, type CanonicalEvent } from '../src/analysis/events';
import { analyzeOwnership, type OwnershipAnalysis } from '../src/analysis/ownership';
import { CategoryDialog } from '../src/dialogs/CategoryDialog';
import { ProjectTagDialog } from '../src/dialogs/ProjectTagDialog';
import { RuleDeleteDialog } from '../src/dialogs/RuleDeleteDialog';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';
import { FilterBar } from '../src/ui/FilterBar';
import { buildFilterOptions, normalizeFilters, type FilterState } from '../src/ui/filters';
import { AppNav } from '../src/ui/AppNav';
import { StoredRulesPanel } from '../src/views/StoredRulesPanel';
import { TransaksiView } from '../src/views/TransaksiView';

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

function fixture(): {
  events: CanonicalEvent[];
  ownership: OwnershipAnalysis;
  rules: Rules;
  purchaseA: CanonicalEvent;
  purchaseB: CanonicalEvent;
  transfer: CanonicalEvent;
} {
  const reports = [
    report('des', [
      row('2026-12-12', -4_500_000, 'PEMBELIAN KEDAI CONTOH', 'payment', { pages: [4] }),
      row('2026-12-12', -2_500_000, 'PEMBELIAN KEDAI CONTOH', 'payment', { pages: [1] }),
      row('2026-12-13', -5_000_000, 'TRANSFER KE REKENING CONTOH B', 'transfer', {
        pages: [5],
      }),
      row('2026-12-14', 5_000_000, 'GAJI SINTETIS', 'transfer', { pages: [1] }),
      row('2026-12-15', -20_000_000, 'TARIK TUNAI ATM', 'other', { pages: [2] }),
    ]),
    report('nov', [row('2026-11-10', -1_500_000, 'PEMBELIAN NOVEMBER', 'payment')]),
  ];
  const events = analyzeEvents(reports, emptyRules()).events;
  const purchaseA = events.find(
    (event) => event.date === '2026-12-12' && event.amount.minor === -4_500_000,
  )!;
  const purchaseB = events.find(
    (event) => event.date === '2026-12-12' && event.amount.minor === -2_500_000,
  )!;
  const transfer = events.find((event) => event.description.startsWith('TRANSFER KE'))!;
  const ownership = analyzeOwnership(events, emptyRules());
  let rules: Rules = {
    ...emptyRules(),
    categoryCorrections: { [purchaseA.id]: 'lainnya' },
    merchantRules: [
      {
        id: 'merchant:pembelian-kedai-contoh',
        merchantKey: 'PEMBELIAN KEDAI CONTOH',
        merchantLabel: 'PEMBELIAN KEDAI CONTOH',
        categoryId: 'makan-minum',
        createdAt: '2026-12-22T08:00:00.000Z',
      },
    ],
  };
  rules = {
    ...rules,
    projectTags: { [purchaseA.id]: 'Proyek Contoh A' },
    projectTagNames: ['Proyek Contoh A'],
  };
  return { events, ownership, rules, purchaseA, purchaseB, transfer };
}

function baseFilters(overrides: Partial<FilterState> = {}): FilterState {
  return { month: '2026-12', currency: 'IDR', project: 'semua', ...overrides };
}

function renderTransaksi(filters: FilterState = baseFilters()) {
  const data = fixture();
  const options = buildFilterOptions(data.events, data.rules, data.ownership);
  const normalized = normalizeFilters(filters, options);
  return renderToStaticMarkup(
    <TransaksiView
      events={data.events}
      rules={data.rules}
      ownershipAnalysis={data.ownership}
      filters={normalized}
      filterOptions={options}
      onFiltersChange={() => undefined}
      onClearProjectFilter={() => undefined}
      onSaveCategoryCorrection={async () => true}
      onRemoveCategoryCorrection={async () => true}
      onSaveMerchantRule={async () => true}
      onRemoveMerchantRule={async () => true}
      onSaveProjectTag={async () => true}
    />,
  );
}

describe('Transaksi, filter bersama, dan Kategori #12', () => {
  it('mengaktifkan tab Transaksi di navigasi bersama tab Ringkasan tanpa menampilkan Peta yang belum siap', () => {
    const html = renderToStaticMarkup(<AppNav view="transaksi" pendingReview={0} />);
    expect(html).toContain('href="#/transaksi"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('>Transaksi<');
    expect(html).toContain('Ringkasan bulanan');
    expect(html).not.toContain('Peta aliran dana');
  });

  it('merender filter bersama dengan IDR default, kontrol bulan, dan opsi Penanda proyek', () => {
    const data = fixture();
    const options = buildFilterOptions(data.events, data.rules, data.ownership);
    const html = renderToStaticMarkup(
      <FilterBar
        filters={baseFilters()}
        options={options}
        onChange={() => undefined}
        onClearProject={() => undefined}
      />,
    );
    expect(html).toContain('Bulan');
    expect(html).toContain('Mata uang');
    expect(html).toContain('Penanda proyek');
    expect(html).toContain('aria-label="Bulan lebih lama"');
    expect(html).toContain('aria-label="Bulan lebih baru"');
    expect(html).toContain('Desember 2026');
    expect(html).toMatch(/<option[^>]*value="IDR"[^>]*selected/);
    expect(html).toContain('Semua transaksi');
    expect(html).toContain('Tanpa penanda proyek');
    expect(html).toContain('Proyek Contoh A');
  });

  it('menampilkan tabel transaksi dengan prioritas Kategori, sumber, Penanda proyek, bukti, dan baris non-Pengeluaran', () => {
    const html = renderTransaksi();

    expect(html).toContain('DAFTAR TRANSAKSI');
    expect(html).toContain('Daftar transaksi');
    expect(html).toContain('Tabel daftar transaksi');
    expect(html).toContain('Menampilkan 1-5 dari 5 transaksi');
    expect(html).not.toContain('PEMBELIAN NOVEMBER');
    expect(html).not.toContain('Tidak ada transaksi untuk filter ini.');

    expect(html).toContain('class="category-trigger"');
    expect(html).toContain('Lainnya');
    expect(html).toContain('Sumber kategori: Koreksi transaksi');
    expect(html).toContain('Makan &amp; minum');
    expect(html).toContain('Sumber kategori: Aturan merchant');
    expect(html).toContain('Proyek Contoh A');
    expect(html).toContain('+ Penanda proyek');
    expect(html).toContain('class="project-trigger project-trigger-empty"');
    expect(html).toContain('Tidak berlaku');
    expect(html).toContain('Perlu ditinjau');
    expect(html).toContain('Dana belum terlacak');
    expect(html).toContain('class="evidence-toggle"');
    expect(html).toContain('1 bukti');
    expect(html).toContain('Tampilkan:');
    expect(html).toContain('Bulan');
  });

  it('menyaring dengan Penanda proyek dan menyediakan tombol Hapus filter Penanda proyek', () => {
    const html = renderTransaksi(baseFilters({ project: 'Proyek Contoh A' }));

    expect(html).toContain('Hapus filter Penanda proyek');
    expect(html).toContain('Menampilkan 1-1 dari 1 transaksi');
    expect(html).toContain('Lainnya');
    expect(html).not.toContain('TRANSFER KE REKENING CONTOH B');
    expect(html).not.toContain('Rp25.000,00');
    expect(html).not.toContain('Rp50.000,00');
  });

  it('menampilkan empty state saat belum ada data atau filter kosong', () => {
    const emptyOptions = { months: [], currencies: ['IDR'], projectTags: [] };
    const noData = renderToStaticMarkup(
      <TransaksiView
        events={[]}
        rules={emptyRules()}
        ownershipAnalysis={{
          classifications: {},
          transfers: [],
          candidates: [],
          resolved: [],
          untracked: [],
          internalTransfers: [],
          pairs: [],
          rememberedAccounts: [],
          orphanDecisionKeys: [],
        }}
        filters={{ month: null, currency: 'IDR', project: 'semua' }}
        filterOptions={emptyOptions}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onRemoveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    expect(noData).toContain('Belum ada transaksi untuk ditampilkan.');
    expect(noData).toContain('Impor laporan lebih dulu.');
    expect(noData).toContain('Tambah laporan');

    const emptyFilter = renderToStaticMarkup(
      <TransaksiView
        events={fixture().events}
        rules={fixture().rules}
        ownershipAnalysis={fixture().ownership}
        filters={baseFilters({ month: '2026-10', project: 'Proyek Contoh A' })}
        filterOptions={buildFilterOptions(fixture().events, fixture().rules, fixture().ownership)}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onRemoveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    expect(emptyFilter).toContain('Tidak ada transaksi untuk filter ini.');
    expect(emptyFilter).toContain('Ubah bulan, mata uang, atau Penanda proyek.');
    expect(emptyFilter).toContain('Hapus filter Penanda proyek');
  });

  it('merender dialog Ubah kategori dengan 10 pilihan, rantai prioritas, dan dua aksi simpan', () => {
    const data = fixture();
    const resolution: CategoryResolution = resolveCategory(data.purchaseA, data.rules);
    const html = renderToStaticMarkup(
      <CategoryDialog
        open
        event={data.purchaseA}
        resolution={resolution}
        merchantLabel="PEMBELIAN KEDAI CONTOH"
        hasCorrection
        otherAffectedCount={2}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onSaveCorrection={() => undefined}
        onSaveMerchantRule={() => undefined}
        onRemoveCorrection={() => undefined}
      />,
    );

    expect(html).toContain('Ubah kategori');
    expect(html).toContain('12/12/2026');
    expect(html).toContain('PEMBELIAN KEDAI CONTOH');
    expect(html).toContain('Rp45.000,00');
    expect(html).toContain('Sumber kategori:');
    expect(html).toContain('Koreksi transaksi');
    expect(html).toContain('Aturan merchant');
    expect(html).toContain('Bawaan');
    expect(html).toContain('<legend>Pilih kategori</legend>');
    for (const category of BUILT_IN_CATEGORIES) {
      expect(html).toContain(category.name.replaceAll('&', '&amp;'));
    }
    expect(html).toContain(
      'Gunakan Kategori ini untuk transaksi dari merchant yang sama. Koreksi pada masing-masing transaksi tetap diutamakan.',
    );
    expect(html).toContain(
      'Berlaku untuk 2 transaksi lain di merchant ini (semua bulan) yang belum punya koreksi khusus.',
    );
    expect(html).toContain('Koreksi khusus transaksi ini akan dilepas agar mengikuti aturan baru.');
    expect(html).toContain('>Hapus koreksi khusus</button>');
    expect(html).toContain('>Batal</button>');
    expect(html).toContain('>Simpan aturan merchant</button>');
    expect(html).toContain('>Simpan untuk transaksi ini</button>');
  });

  it('menonaktifkan aturan merchant bila nama merchant tidak terbaca', () => {
    const event = fixture().purchaseA;
    const html = renderToStaticMarkup(
      <CategoryDialog
        open
        event={{ ...event, description: '', matchedOrder: undefined }}
        resolution={resolveCategory(event, emptyRules())}
        merchantLabel={null}
        hasCorrection={false}
        otherAffectedCount={0}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onSaveCorrection={() => undefined}
        onSaveMerchantRule={() => undefined}
        onRemoveCorrection={() => undefined}
      />,
    );
    expect(html).toContain('Aturan merchant tidak tersedia karena nama merchant tidak terbaca.');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Simpan aturan merchant<\/button>/);
    expect(html).not.toContain('Hapus koreksi khusus');
  });

  it('merender dialog Penanda proyek dengan opsi tanpa penanda, registry tag, dan input tag baru', () => {
    const data = fixture();
    const html = renderToStaticMarkup(
      <ProjectTagDialog
        open
        event={data.purchaseB}
        currentTag={undefined}
        allTags={['Proyek Contoh A', 'Proyek Lama']}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain('Penanda proyek');
    expect(html).toContain(
      'Opsional. Tambahkan penanda untuk menyaring biaya yang terkait dengan pekerjaan tertentu.',
    );
    expect(html).toContain(
      'Penanda proyek terpisah dari Kategori dan hanya berlaku untuk transaksi ini.',
    );
    expect(html).toContain('Tanpa penanda proyek');
    expect(html).toContain('Proyek Contoh A');
    expect(html).toContain('Proyek Lama');
    expect(html).toContain('Buat penanda baru');
    expect(html).toContain('placeholder="Masukkan nama penanda"');
    expect(html).toContain('>Batal</button>');
    expect(html).toContain('>Simpan penanda</button>');
  });

  it('menampilkan aturan merchant tersimpan, jumlah pemakaian, dan dialog hapus aturan', () => {
    const data = fixture();
    const html = renderToStaticMarkup(
      <StoredRulesPanel
        rules={data.rules}
        ownershipAnalysis={data.ownership}
        canonicalEvents={data.events}
        onForgetAccount={() => undefined}
        onRemoveMerchantRule={() => undefined}
      />,
    );
    expect(html).toContain('Aturan merchant (1)');
    expect(html).toContain('PEMBELIAN KEDAI CONTOH');
    expect(html).toContain('Makan &amp; minum');
    expect(html).toContain('1 transaksi memakai aturan ini');
    expect(html).toContain('>Hapus aturan</button>');
    expect(html).toContain('1 koreksi transaksi');
    expect(html).toContain('1 transaksi berpenanda proyek');

    const empty = renderToStaticMarkup(
      <StoredRulesPanel
        rules={emptyRules()}
        ownershipAnalysis={{
          classifications: {},
          transfers: [],
          candidates: [],
          resolved: [],
          untracked: [],
          internalTransfers: [],
          pairs: [],
          rememberedAccounts: [],
          orphanDecisionKeys: [],
        }}
        canonicalEvents={[]}
        onForgetAccount={() => undefined}
        onRemoveMerchantRule={() => undefined}
      />,
    );
    expect(empty).toContain('Belum ada aturan merchant.');
    expect(empty).toContain('Belum ada rekening tujuan yang diingat.');

    const dialog = renderToStaticMarkup(
      <RuleDeleteDialog
        open
        subjectLabel="PEMBELIAN KEDAI CONTOH → Makan & minum"
        affectedCount={2}
        busy={false}
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(dialog).toContain('Hapus aturan merchant?');
    expect(dialog).toContain('PEMBELIAN KEDAI CONTOH → Makan &amp; minum');
    expect(dialog).toContain(
      '2 transaksi yang memakai aturan ini akan kembali ke koreksi khusus masing-masing atau Kategori bawaan.',
    );
    expect(dialog).toContain('>Hapus aturan</button>');
  });
});
