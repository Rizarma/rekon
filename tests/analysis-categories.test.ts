import { describe, expect, it } from 'vitest';

import {
  BUILT_IN_CATEGORIES,
  allProjectTagNames,
  categoryName,
  countMerchantRuleUsage,
  defaultCategoryFor,
  merchantKeyFor,
  merchantLabelFor,
  projectTagFor,
  removeCategoryCorrection,
  removeMerchantRule,
  resolveCategory,
  saveCategoryCorrection,
  saveMerchantRule,
  saveProjectTag,
  usedProjectTags,
  withProjectTag,
} from '../src/analysis/categories';
import type { AnalysisReport, CanonicalEvent } from '../src/analysis/events';
import { analyzeEvents } from '../src/analysis/events';
import { analyzeOwnership } from '../src/analysis/ownership';
import { money, type ImportResult, type Row, type Statement } from '../src/model';
import { emptyRules, type Rules } from '../src/store';

function row(date: string, minor: number, description: string, overrides: Partial<Row> = {}): Row {
  return {
    date,
    description,
    kind: minor >= 0 ? 'credit' : 'debit',
    entryType: minor >= 0 ? 'transfer' : 'payment',
    amount: money(minor),
    pages: [1],
    ...overrides,
  };
}

function report(key: string, rows: Row[]): AnalysisReport {
  const statement: Statement = {
    provider: 'Bank Contoh',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    account: 'Rekening Contoh A',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows,
    warnings: [],
  };
  const result: ImportResult = {
    fileName: `${key}.pdf`,
    status: 'ok',
    statements: [statement],
    warnings: [],
    pageCount: 2,
    fingerprint: key.padEnd(64, '3').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function eventsFor(rows: Row[]): CanonicalEvent[] {
  return analyzeEvents([report('sumber', rows)], emptyRules()).events;
}

const purchases = () =>
  eventsFor([
    row('2026-12-12', -4_500_000, 'PEMBELIAN KEDAI CONTOH'),
    row('2026-12-12', -2_500_000, 'PEMBELIAN KEDAI CONTOH'),
    row('2026-12-13', -1_000_000, 'TRANSFER KE REKENING CONTOH B', { entryType: 'transfer' }),
    row('2026-12-13', 5_000_000, 'GAJI SINTETIS', { entryType: 'transfer' }),
  ]);

describe('analisis categories dan Penanda proyek #12', () => {
  it('memiliki sepuluh Kategori bawaan dengan ID stabil dan nama final', () => {
    expect(BUILT_IN_CATEGORIES.map((item) => [item.id, item.name])).toEqual([
      ['makan-minum', 'Makan & minum'],
      ['belanja-harian', 'Belanja harian'],
      ['transportasi', 'Transportasi'],
      ['rumah-tagihan', 'Rumah & tagihan'],
      ['langganan', 'Langganan'],
      ['kesehatan', 'Kesehatan'],
      ['pendidikan', 'Pendidikan'],
      ['hiburan', 'Hiburan'],
      ['biaya-administrasi', 'Biaya administrasi'],
      ['lainnya', 'Lainnya'],
    ]);
    expect(categoryName('makan-minum')).toBe('Makan & minum');
    expect(categoryName('tidak-ada')).toBeUndefined();
  });

  it('memetakan Kategori bawaan dari keterangan dan memakai Lainnya untuk yang tidak dikenali', () => {
    const cases: [string, string][] = [
      ['GOFOOD WARUNG SINTETIS', 'makan-minum'],
      ['KOPI SINTETIS KEMANG', 'makan-minum'],
      ['GORIDE KE KANTOR', 'transportasi'],
      ['BENSIN DAN PARKIR', 'transportasi'],
      ['BELANJA BULANAN INDOMARET', 'belanja-harian'],
      ['TAGIHAN LISTRIK PLN', 'rumah-tagihan'],
      ['LANGGANAN SPOTIFY', 'langganan'],
      ['APOTEK SEHAT', 'kesehatan'],
      ['KURSUS BAHASA', 'pendidikan'],
      ['TIKET BIOSKOP', 'hiburan'],
      ['KETERANGAN TANPA PETUNJUK', 'lainnya'],
    ];
    for (const [description, expected] of cases) {
      const event = eventsFor([row('2026-12-12', -1_000_000, description)])[0]!;
      expect(defaultCategoryFor(event), description).toBe(expected);
    }
    const fee = eventsFor([
      row('2026-12-12', -250_000, 'BIAYA ADMINISTRASI TRANSFER', { entryType: 'fee' }),
    ])[0]!;
    expect(defaultCategoryFor(fee)).toBe('biaya-administrasi');
  });

  it('menerapkan prioritas koreksi khusus transaksi > aturan merchant > bawaan tanpa mengubah transaksi lain', () => {
    const events = purchases();
    const [purchaseA, purchaseB, transfer] = events;
    expect(purchaseA).toBeDefined();
    expect(purchaseB).toBeDefined();
    expect(transfer).toBeDefined();
    if (!purchaseA || !purchaseB) throw new Error('data uji tidak lengkap');
    expect(merchantLabelFor(purchaseA)).toBe('PEMBELIAN KEDAI CONTOH');
    expect(merchantKeyFor(purchaseA)).toBe('PEMBELIAN KEDAI CONTOH');

    const base = emptyRules();
    expect(resolveCategory(purchaseA, base)).toMatchObject({
      categoryId: 'lainnya',
      source: 'default',
      sourceLabel: 'Bawaan',
    });

    const correctedA: Rules = saveCategoryCorrection(base, purchaseA.id, 'lainnya');
    expect(resolveCategory(purchaseA, correctedA)).toMatchObject({
      categoryId: 'lainnya',
      source: 'correction',
      sourceLabel: 'Koreksi transaksi',
    });
    expect(resolveCategory(purchaseB, correctedA)).toMatchObject({
      categoryId: 'lainnya',
      source: 'default',
    });

    const withRule: Rules = saveMerchantRule(
      correctedA,
      purchaseB,
      'makan-minum',
      '2026-12-22T08:00:00.000Z',
    );
    expect(resolveCategory(purchaseA, withRule)).toMatchObject({
      categoryId: 'lainnya',
      source: 'correction',
      sourceLabel: 'Koreksi transaksi',
    });
    expect(resolveCategory(purchaseB, withRule)).toMatchObject({
      categoryId: 'makan-minum',
      source: 'merchant-rule',
      sourceLabel: 'Aturan merchant',
    });
    expect(withRule.merchantRules).toHaveLength(1);
    expect(withRule.merchantRules[0]).toMatchObject({
      merchantKey: 'PEMBELIAN KEDAI CONTOH',
      categoryId: 'makan-minum',
    });

    const withoutCorrectionA: Rules = removeCategoryCorrection(withRule, purchaseA.id);
    expect(resolveCategory(purchaseA, withoutCorrectionA)).toMatchObject({
      categoryId: 'makan-minum',
      source: 'merchant-rule',
    });

    const withoutRule: Rules = removeMerchantRule(withRule, withRule.merchantRules[0]?.id ?? '');
    expect(resolveCategory(purchaseB, withoutRule)).toMatchObject({
      categoryId: 'lainnya',
      source: 'default',
    });
    expect(resolveCategory(purchaseA, withoutRule)).toMatchObject({
      categoryId: 'lainnya',
      source: 'correction',
    });

    // Menyimpan aturan merchant dari transaksi yang sudah dikoreksi melepas koreksi transaksi itu.
    const replacement: Rules = saveMerchantRule(
      withRule,
      purchaseA,
      'belanja-harian',
      '2026-12-22T08:01:00.000Z',
    );
    expect(replacement.merchantRules).toHaveLength(1);
    expect(replacement.merchantRules[0]?.categoryId).toBe('belanja-harian');
    expect(replacement.categoryCorrections[purchaseA.id]).toBeUndefined();
    expect(resolveCategory(purchaseA, replacement)).toMatchObject({
      categoryId: 'belanja-harian',
      source: 'merchant-rule',
    });
  });

  it('menghitung pemakaian aturan merchant dan tidak menerapkannya pada transaksi yang dikoreksi khusus', () => {
    const events = purchases();
    const [a, b] = events;
    if (!a || !b) throw new Error('data uji tidak lengkap');
    let rules = saveCategoryCorrection(emptyRules(), a.id, 'hiburan');
    rules = saveMerchantRule(rules, b, 'makan-minum', '2026-12-22T08:02:00.000Z');
    const ownership = analyzeOwnership(events, rules);
    const ruleId = rules.merchantRules[0]?.id ?? '';
    expect(countMerchantRuleUsage(events, rules, ownership)).toEqual({ [ruleId]: 1 });
  });

  it('mengelola Penanda proyek sebagai data terpisah dari Kategori, unik tanpa membedakan huruf besar-kecil', () => {
    const events = purchases();
    const [a, b] = events;
    if (!a || !b) throw new Error('data uji tidak lengkap');
    let rules = saveProjectTag(emptyRules(), a.id, '  Proyek Contoh A  ');
    expect(projectTagFor(rules, a.id)).toBe('Proyek Contoh A');
    expect(rules.projectTagNames).toEqual(['Proyek Contoh A']);

    rules = saveProjectTag(rules, b.id, 'proyek contoh a');
    expect(projectTagFor(rules, b.id)).toBe('Proyek Contoh A');
    expect(rules.projectTagNames).toEqual(['Proyek Contoh A']);

    // Tag tetap terdaftar meskipun dilepas dari transaksi.
    rules = withProjectTag(rules, a.id, null);
    expect(projectTagFor(rules, a.id)).toBeUndefined();
    expect(allProjectTagNames(rules)).toEqual(['Proyek Contoh A']);
    expect(projectTagFor(rules, b.id)).toBe('Proyek Contoh A');

    const ownership = analyzeOwnership(events, rules);
    expect(usedProjectTags(events, rules, ownership)).toEqual(['Proyek Contoh A']);
    const resolved = resolveCategory(b, rules);
    expect(resolved.categoryId).toBe('lainnya');
    expect(rules.projectTags?.[b.id]).toBe('Proyek Contoh A');
    expect(rules.categoryCorrections).toEqual({});
  });

  it('tidak membuat aturan merchant untuk transaksi tanpa nama merchant', () => {
    const event = eventsFor([row('2026-12-12', -1_000_000, '')])[0]!;
    expect(merchantLabelFor(event)).toBeNull();
    expect(
      saveMerchantRule(emptyRules(), event, 'makan-minum', '2026-12-22T08:03:00.000Z'),
    ).toEqual(emptyRules());
  });

  it('menormalisasi prefiks tanggal dan gateway BCA e-banking pada kunci merchant agar cocok lintas tanggal', () => {
    const events = eventsFor([
      row(
        '2026-01-01',
        -10_000_000,
        'TRSF E-BANKING DB 0101/FTFVA/WS95271 80777/TOKOPEDIA 081200000000',
      ),
      row(
        '2026-01-01',
        -10_000_000,
        'TRSF E-BANKING DB 0101/FTFVA/WS95271 122/SHOPEEPAY 081200000000',
      ),
      row(
        '2026-01-15',
        -20_000_000,
        'TRSF E-BANKING DB 1501/FTFVA/WS95271 80777/TOKOPEDIA 081200000000',
      ),
    ]);
    const vaJan01 = events.find(
      (item) => item.date === '2026-01-01' && item.description.includes('TOKOPEDIA'),
    );
    const vaJan15 = events.find(
      (item) => item.date === '2026-01-15' && item.description.includes('TOKOPEDIA'),
    );
    const vaDifferent = events.find((item) => item.description.includes('SHOPEEPAY'));
    if (!vaJan01 || !vaJan15 || !vaDifferent) throw new Error('data uji tidak lengkap');

    expect(merchantLabelFor(vaJan01)).toBe('80777/TOKOPEDIA 081200000000');
    expect(merchantKeyFor(vaJan01)).toBe('80777/TOKOPEDIA 081200000000');
    expect(merchantKeyFor(vaJan15)).toBe(merchantKeyFor(vaJan01));
    expect(merchantKeyFor(vaDifferent)).not.toBe(merchantKeyFor(vaJan01));

    const rules = saveMerchantRule(
      emptyRules(),
      vaJan01,
      'belanja-harian',
      '2026-01-20T08:00:00.000Z',
    );
    expect(resolveCategory(vaJan15, rules)).toMatchObject({
      categoryId: 'belanja-harian',
      source: 'merchant-rule',
    });
  });
});
