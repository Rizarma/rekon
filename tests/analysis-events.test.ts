import { describe, expect, it } from 'vitest';

import {
  analyzeEvents,
  dedupeDecisionKey,
  dedupeDeletionImpact,
  summarizeEvents,
  withDedupeDecision,
  withoutDedupeDecision,
  type AnalysisReport,
} from '../src/analysis/events';
import { money, type ImportResult, type Row, type Statement } from '../src/model';
import { emptyRules, type Rules } from '../src/store';

interface RowOptions {
  description?: string;
  externalId?: string;
  pages?: number[];
  currency?: string;
}

function row(date: string, minor: number, options: RowOptions = {}): Row {
  const currency = options.currency ?? 'IDR';
  return {
    date,
    description: options.description ?? 'TRANSAKSI SINTETIS',
    kind: minor >= 0 ? 'credit' : 'debit',
    amount: money(minor, currency),
    ...(options.externalId ? { externalId: options.externalId } : {}),
    pages: options.pages ?? [1],
  };
}

function statement(rows: Row[], overrides: Partial<Statement> = {}): Statement {
  return {
    provider: 'BCA',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    account: 'Rekening Contoh',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows,
    warnings: [],
    ...overrides,
  };
}

function report(
  key: string,
  fileName: string,
  statements: Statement[],
  overrides: Partial<ImportResult> = {},
): AnalysisReport {
  const result: ImportResult = {
    fileName,
    status: 'ok',
    statements,
    warnings: [],
    pageCount: 2,
    fingerprint: key.padEnd(64, 'a').slice(0, 64),
    pageFingerprints: ['1'.repeat(64), '2'.repeat(64)],
    ...overrides,
  };
  return { key, id: result.fingerprint ?? key, result };
}

function twoUnidentifiedReports(): AnalysisReport[] {
  const left = report('laporan-kiri', 'mutasi-utama-des.pdf', [
    statement([row('2026-12-12', -4_500_000, { description: 'Kedai Contoh', pages: [3] })]),
  ]);
  const right = report('laporan-kanan', 'mutasi-tambahan-des.pdf', [
    statement([row('2026-12-12', -4_500_000, { description: 'Kedai Contoh', pages: [1] })]),
  ]);
  return [left, right];
}

describe('analisis events — deduplikasi #9', () => {
  it('isi identik dengan nama berkas berbeda tidak menambah kejadian maupun kandidat', () => {
    const first = report('sama', 'salinan-pertama.pdf', [
      statement([row('2026-12-02', -2_500_000, { description: 'Kedai Contoh' })]),
    ]);
    const second = report('sama', 'salinan-kedua.pdf', [
      statement([row('2026-12-02', -2_500_000, { description: 'Kedai Contoh' })]),
    ]);

    const analysis = analyzeEvents([first, second], emptyRules());

    expect(analysis.events).toHaveLength(1);
    expect(analysis.events[0]?.evidence).toHaveLength(1);
    expect(analysis.events[0]?.evidence[0]?.fileName).toBe('salinan-pertama.pdf');
    expect(analysis.candidates).toEqual([]);
    expect(summarizeEvents(analysis.events)).toEqual([
      { currency: 'IDR', transactions: 1, debitMinor: 2_500_000n, creditMinor: 0n },
    ]);
  });

  it('ID unik konsisten dalam rekening sama menautkan seluruh bukti menjadi satu kejadian', () => {
    const periods = [
      { months: ['2026-11', '2026-12'], raw: 'NOVEMBER-DESEMBER 2026' },
      { months: ['2026-12', '2027-01'], raw: 'DESEMBER 2026-JANUARI 2027' },
    ];
    const first = report('periode-a', 'laporan-nov-des.pdf', [
      statement(
        [
          row('2026-12-05', -12_500_000, {
            description: 'TRANSFER KE REKENING LAIN',
            externalId: 'ID-UNIK-001',
            pages: [2],
          }),
        ],
        { period: periods[0] },
      ),
    ]);
    const second = report('periode-b', 'laporan-des-jan.pdf', [
      statement(
        [
          row('2026-12-05', -12_500_000, {
            description: 'TRANSFER KE REKENING LAIN',
            externalId: 'ID-UNIK-001',
            pages: [1, 2],
          }),
        ],
        { period: periods[1] },
      ),
    ]);

    const analysis = analyzeEvents([first, second], emptyRules());

    expect(analysis.candidates).toEqual([]);
    expect(analysis.events).toHaveLength(1);
    expect(analysis.events[0]).toMatchObject({
      date: '2026-12-05',
      description: 'TRANSFER KE REKENING LAIN',
      amount: { minor: -12_500_000, currency: 'IDR' },
      externalIds: ['ID-UNIK-001'],
    });
    expect(
      analysis.events[0]?.evidence.map((item) => [item.fileName, item.pages, item.reportKey]),
    ).toEqual([
      ['laporan-nov-des.pdf', [2], 'periode-a'],
      ['laporan-des-jan.pdf', [1, 2], 'periode-b'],
    ]);
    expect(summarizeEvents(analysis.events)[0]?.transactions).toBe(1);
  });

  it('ID sama di rekening berbeda tidak digabung otomatis', () => {
    const bca = report('bca', 'bca-des.pdf', [
      statement([
        row('2026-12-05', -12_500_000, {
          description: 'TRANSFER KELUAR',
          externalId: 'ID-SAMA-001',
        }),
      ]),
    ]);
    const seabank = report('seabank', 'seabank-des.pdf', [
      statement(
        [
          row('2026-12-05', -12_500_000, {
            description: 'TRANSFER KELUAR',
            externalId: 'ID-SAMA-001',
          }),
        ],
        { provider: 'SeaBank', variant: 'rekening-tabungan', account: 'Tabungan SeaBank' },
      ),
    ]);

    const analysis = analyzeEvents([bca, seabank], emptyRules());

    expect(analysis.events).toHaveLength(2);
    expect(analysis.events.every((event) => event.evidence.length === 1)).toBe(true);
    expect(analysis.candidates).toEqual([]);
  });

  it('tanggal dan nominal sama tanpa ID unik bersama masuk antrean dan bisa digabung, dipisah, lalu diurungkan', () => {
    const reports = twoUnidentifiedReports();
    const initial = analyzeEvents(reports, emptyRules());

    expect(initial.events).toHaveLength(2);
    expect(initial.candidates).toHaveLength(1);
    const candidate = initial.candidates[0];
    expect(candidate).toMatchObject({
      date: '2026-12-12',
      amount: { minor: -4_500_000, currency: 'IDR' },
      evidenceCount: 2,
    });
    expect(candidate?.id).toBe(
      dedupeDecisionKey(candidate?.left.id ?? '', candidate?.right.id ?? ''),
    );
    expect(
      [candidate?.left, candidate?.right]
        .map((side) => [side?.evidence[0]?.fileName, side?.evidence[0]?.pages])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['mutasi-tambahan-des.pdf', [1]],
      ['mutasi-utama-des.pdf', [3]],
    ]);

    const mergeRules: Rules = withDedupeDecision(
      emptyRules(),
      candidate?.id ?? '',
      'merge',
      '2026-12-22T02:00:00.000Z',
    );
    const merged = analyzeEvents(reports, mergeRules);
    expect(merged.candidates).toEqual([]);
    expect(merged.events).toHaveLength(1);
    expect(merged.events[0]?.evidence.map((item) => item.fileName).sort()).toEqual([
      'mutasi-tambahan-des.pdf',
      'mutasi-utama-des.pdf',
    ]);
    expect(merged.events[0]?.memberIds).toHaveLength(2);
    expect(merged.resolved).toHaveLength(1);
    expect(merged.resolved[0]).toMatchObject({
      key: candidate?.id,
      decision: 'merge',
      decidedAt: '2026-12-22T02:00:00.000Z',
      evidenceCount: 2,
      canUndo: true,
    });
    expect(summarizeEvents(merged.events)).toEqual([
      { currency: 'IDR', transactions: 1, debitMinor: 4_500_000n, creditMinor: 0n },
    ]);

    const separateRules: Rules = withDedupeDecision(
      emptyRules(),
      candidate?.id ?? '',
      'separate',
      '2026-12-22T02:01:00.000Z',
    );
    const separated = analyzeEvents(reports, separateRules);
    expect(separated.candidates).toEqual([]);
    expect(separated.events).toHaveLength(2);
    expect(separated.resolved[0]?.decision).toBe('separate');
    expect(summarizeEvents(separated.events)[0]?.transactions).toBe(2);

    const undone = analyzeEvents(reports, withoutDedupeDecision(mergeRules, candidate?.id ?? ''));
    expect(undone.resolved).toEqual([]);
    expect(undone.candidates).toHaveLength(1);
    expect(undone.events).toHaveLength(2);
  });

  it('dua pembelian berbeda dalam satu laporan tidak menjadi kandidat duplikat', () => {
    const singleReport = report('satu', 'satu-laporan.pdf', [
      statement([
        row('2026-12-12', -4_500_000, { description: 'Kedai Contoh', pages: [1] }),
        row('2026-12-12', -4_500_000, { description: 'Kedai Contoh', pages: [2] }),
      ]),
    ]);

    const analysis = analyzeEvents([singleReport], emptyRules());

    expect(analysis.events).toHaveLength(2);
    expect(analysis.candidates).toEqual([]);
  });

  it('dua sisi transfer antar rekening berbeda bukan kandidat duplikat', () => {
    const source = report('sumber', 'rekening-a.pdf', [
      statement([row('2026-12-12', -5_000_000, { description: 'TRANSFER KELUAR REKENING A' })]),
    ]);
    const destination = report('tujuan', 'rekening-b.pdf', [
      statement([row('2026-12-12', -5_000_000, { description: 'TRANSFER KELUAR REKENING B' })], {
        provider: 'SeaBank',
        variant: 'rekening-tabungan',
        account: 'Tabungan SeaBank',
      }),
    ]);

    const analysis = analyzeEvents([source, destination], emptyRules());

    expect(analysis.candidates).toEqual([]);
    expect(analysis.events).toHaveLength(2);
  });

  it('keputusan yatim disaring dan penghapusan satu laporan mempertahankan kejadian dengan bukti tersisa', () => {
    const reports = twoUnidentifiedReports();
    const initial = analyzeEvents(reports, emptyRules());
    const candidate = initial.candidates[0];
    const rules = withDedupeDecision(
      emptyRules(),
      candidate?.id ?? '',
      'merge',
      '2026-12-22T02:00:00.000Z',
    );

    // Hapus laporan kiri: bukti kanan tetap ada, urungkan tidak lagi tersedia.
    const afterLeftDelete = analyzeEvents([reports[1]!], rules);
    expect(afterLeftDelete.events).toHaveLength(1);
    expect(afterLeftDelete.events[0]?.evidence).toHaveLength(1);
    expect(afterLeftDelete.events[0]?.evidence[0]?.reportKey).toBe('laporan-kanan');
    expect(afterLeftDelete.candidates).toEqual([]);
    expect(afterLeftDelete.resolved).toHaveLength(1);
    expect(afterLeftDelete.resolved[0]).toMatchObject({ evidenceCount: 1, canUndo: false });
    const mergedAnalysis = analyzeEvents(reports, rules);
    expect(dedupeDeletionImpact(mergedAnalysis, 'laporan-kiri')).toEqual({
      keptEvents: 1,
      removedEvents: 0,
    });
    expect(dedupeDeletionImpact(initial, 'laporan-kiri')).toEqual({
      keptEvents: 0,
      removedEvents: 1,
    });
    expect(dedupeDeletionImpact(initial, 'laporan-tidak-ada')).toEqual({
      keptEvents: 0,
      removedEvents: 0,
    });

    // Hapus kedua laporan: tidak ada kejadian atau riwayat hantu.
    const afterBothDelete = analyzeEvents([], rules);
    expect(afterBothDelete.events).toEqual([]);
    expect(afterBothDelete.candidates).toEqual([]);
    expect(afterBothDelete.resolved).toEqual([]);
    expect(afterBothDelete.orphanDecisionKeys).toEqual([candidate?.id]);

    const ghostRules = withDedupeDecision(
      emptyRules(),
      dedupeDecisionKey('baris-hilang-a', 'baris-hilang-b'),
      'merge',
      '2026-12-22T02:02:00.000Z',
    );
    const withGhost = analyzeEvents(reports, ghostRules);
    expect(withGhost.resolved).toEqual([]);
    expect(withGhost.orphanDecisionKeys).toEqual([
      dedupeDecisionKey('baris-hilang-a', 'baris-hilang-b'),
    ]);
  });

  it('mengurutkan kandidat dari tanggal terlama lalu nominal terbesar secara stabil', () => {
    const reports = [
      report('r1', 'r1.pdf', [
        statement([
          row('2026-12-15', -1_000_000, { description: 'Kedai A', pages: [1] }),
          row('2026-12-12', -2_000_000, { description: 'Kedai B', pages: [2] }),
        ]),
      ]),
      report('r2', 'r2.pdf', [
        statement([
          row('2026-12-15', -1_000_000, { description: 'Kedai A', pages: [1] }),
          row('2026-12-12', -2_000_000, { description: 'Kedai B', pages: [2] }),
        ]),
      ]),
    ];

    const analysis = analyzeEvents(reports, emptyRules());
    expect(analysis.candidates.map((item) => [item.date, item.amount.minor])).toEqual([
      ['2026-12-12', -2_000_000],
      ['2026-12-15', -1_000_000],
    ]);
  });
});
