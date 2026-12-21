import { describe, expect, it } from 'vitest';

import { analyzeEvents, summarizeEvents, type AnalysisReport } from '../src/analysis/events';
import {
  analyzeMatching,
  applyMatchesToEvents,
  matchingKey,
  withMatchDecision,
  withoutMatchDecision,
} from '../src/analysis/matching';
import { money, type ImportResult, type Row, type Statement } from '../src/model';
import { emptyRules } from '../src/store';

interface GoPayOptions {
  key?: string;
  fileName?: string;
  date?: string;
  time?: string;
  minor?: number;
  description?: string;
  pages?: number[];
}

function gopayRow(options: GoPayOptions = {}): Row {
  return {
    date: options.date ?? '2026-12-12',
    ...(options.time === undefined
      ? { time: '19:02' }
      : options.time
        ? { time: options.time }
        : {}),
    description: options.description ?? 'PEMBAYARAN QRIS TOKO CONTOH',
    kind: 'debit',
    entryType: 'payment',
    paymentMethod: 'QRIS',
    amount: money(options.minor ?? -7_850_000, 'IDR'),
    pages: options.pages ?? [4],
  };
}

function gopayReport(options: GoPayOptions = {}): AnalysisReport {
  const key = options.key ?? 'gopay';
  const fileName = options.fileName ?? 'contoh-dompet-des.pdf';
  const statement: Statement = {
    provider: 'GoPay',
    variant: 'dompet-digital',
    currency: 'IDR',
    account: 'GoPay Saldo',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows: [gopayRow(options)],
    warnings: [],
  };
  const result: ImportResult = {
    fileName,
    status: 'ok',
    statements: [statement],
    warnings: [],
    pageCount: 5,
    fingerprint: key.padEnd(64, 'c').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

interface GojekOptions {
  key?: string;
  fileName?: string;
  date?: string;
  time?: string;
  minor?: number;
  description?: string;
  service?: string;
  paymentMethod?: string;
  externalId?: string;
  pages?: number[];
}

function gojekRow(options: GojekOptions = {}): Row {
  return {
    date: options.date ?? '2026-12-12',
    ...(options.time === undefined
      ? { time: '19:05' }
      : options.time
        ? { time: options.time }
        : {}),
    description: options.description ?? 'Toko Contoh',
    kind: 'debit',
    entryType: 'payment',
    service: options.service ?? 'GoFood',
    ...(options.paymentMethod === undefined
      ? { paymentMethod: 'GoPay' }
      : options.paymentMethod
        ? { paymentMethod: options.paymentMethod }
        : {}),
    ...(options.externalId === undefined
      ? { externalId: 'ORD-CONTOH-001' }
      : options.externalId
        ? { externalId: options.externalId }
        : {}),
    amount: money(options.minor ?? -7_850_000, 'IDR'),
    pages: options.pages ?? [2],
  };
}

function gojekReport(options: GojekOptions = {}): AnalysisReport {
  const key = options.key ?? 'gojek';
  const fileName = options.fileName ?? 'contoh-riwayat-gojek-des.pdf';
  const statement: Statement = {
    provider: 'Gojek',
    variant: 'riwayat-pesanan',
    currency: 'IDR',
    kind: 'estimate',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows: [gojekRow(options)],
    warnings: [],
  };
  const result: ImportResult = {
    fileName,
    status: 'ok',
    statements: [statement],
    warnings: [],
    pageCount: 2,
    fingerprint: key.padEnd(64, 'd').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

describe('analisis matching — pencocokan GoPay-Gojek #10', () => {
  it('mencocokkan otomatis bila bukti kuat dan tunggal, memakai nominal GoPay dan rincian Gojek tanpa menggandakan Pengeluaran', () => {
    const reports = [gopayReport(), gojekReport()];
    const matching = analyzeMatching(reports, emptyRules());

    expect(matching.candidates).toEqual([]);
    expect(matching.resolved).toEqual([]);
    expect(matching.matchedPairs).toHaveLength(1);
    expect(matching.matchedPairs[0]).toMatchObject({
      kind: 'auto',
      reasons: {
        amountSame: true,
        methodSame: true,
        timeDifferenceMinutes: 3,
        merchantMatched: true,
      },
    });
    expect(matching.estimates).toEqual([]);

    const events = applyMatchesToEvents(analyzeEvents(reports, emptyRules()).events, matching);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      description: 'GoFood · Toko Contoh',
      amount: { minor: -7_850_000, currency: 'IDR' },
      matchedOrder: {
        service: 'GoFood',
        merchant: 'Toko Contoh',
        externalId: 'ORD-CONTOH-001',
        time: '19:05',
        paymentMethod: 'GoPay',
      },
    });
    expect(events[0]?.evidence.map((item) => [item.fileName, item.pages])).toEqual([
      ['contoh-dompet-des.pdf', [4]],
      ['contoh-riwayat-gojek-des.pdf', [2]],
    ]);
    expect(events[0]?.evidence).toHaveLength(2);
    expect(summarizeEvents(events)).toEqual([
      { currency: 'IDR', transactions: 1, debitMinor: 7_850_000n, creditMinor: 0n },
    ]);
  });

  it('menampilkan kandidat kartu tinjauan bila bukti meragukan, tanpa menambah Pengeluaran kedua', () => {
    const reports = [
      gopayReport({ description: 'PEMBAYARAN QRIS KEDAI LAIN' }),
      gojekReport({ description: 'Toko Contoh' }),
    ];
    const eventsAnalysis = analyzeEvents(reports, emptyRules());
    const matching = analyzeMatching(reports, emptyRules());

    expect(matching.matchedPairs).toEqual([]);
    expect(matching.candidates).toHaveLength(1);
    const candidate = matching.candidates[0];
    expect(candidate).toMatchObject({
      date: '2026-12-12',
      amount: { minor: -7_850_000, currency: 'IDR' },
      reasons: {
        amountSame: true,
        methodSame: true,
        timeDifferenceMinutes: 3,
        merchantMatched: false,
      },
    });
    expect(candidate?.id).toBe(matchingKey(candidate?.gopay.id ?? '', candidate?.gojek.id ?? ''));
    expect(candidate?.gopay.evidence[0]).toMatchObject({
      fileName: 'contoh-dompet-des.pdf',
      pages: [4],
    });
    expect(candidate?.gojek.evidence[0]).toMatchObject({
      fileName: 'contoh-riwayat-gojek-des.pdf',
      pages: [2],
    });
    expect(matching.estimates).toHaveLength(1);
    expect(matching.estimates[0]).toMatchObject({ separated: false });
    expect(matching.estimates[0]?.event.row.description).toBe('Toko Contoh');
    expect(applyMatchesToEvents(eventsAnalysis.events, matching)).toEqual(eventsAnalysis.events);
    expect(summarizeEvents(eventsAnalysis.events)[0]?.transactions).toBe(1);
  });

  it('membuat satu kandidat per pesanan saat beberapa pesanan Gojek bernominal sama', () => {
    const gojekA = gojekReport({
      key: 'gojek-a',
      fileName: 'riwayat-a.pdf',
      externalId: 'ORD-A',
      time: '19:05',
    });
    const gojekB = gojekReport({
      key: 'gojek-b',
      fileName: 'riwayat-b.pdf',
      externalId: 'ORD-B',
      time: '19:06',
    });
    const reports = [gopayReport({ description: 'PEMBAYARAN QRIS KEDAI LAIN' }), gojekA, gojekB];

    const matching = analyzeMatching(reports, emptyRules());

    expect(matching.matchedPairs).toEqual([]);
    expect(matching.candidates).toHaveLength(2);
    expect(new Set(matching.candidates.map((item) => item.gojek.id)).size).toBe(2);
    expect(matching.estimates).toHaveLength(2);
  });

  it('Konfirmasi pasangan memakai nominal GoPay + rincian Gojek dan menghitung Pengeluaran sekali', () => {
    const reports = [
      gopayReport({ description: 'PEMBAYARAN QRIS KEDAI LAIN' }),
      gojekReport({ description: 'Toko Contoh' }),
    ];
    const candidate = analyzeMatching(reports, emptyRules()).candidates[0]!;
    const rules = withMatchDecision(
      emptyRules(),
      candidate.id,
      'confirmed',
      '2026-12-22T04:00:00.000Z',
    );

    const matching = analyzeMatching(reports, rules);

    expect(matching.candidates).toEqual([]);
    expect(matching.matchedPairs).toHaveLength(1);
    expect(matching.matchedPairs[0]?.kind).toBe('confirmed');
    expect(matching.estimates).toEqual([]);
    expect(matching.resolved).toHaveLength(1);
    expect(matching.resolved[0]).toMatchObject({
      key: candidate.id,
      decision: 'confirmed',
      canUndo: true,
    });

    const events = applyMatchesToEvents(analyzeEvents(reports, rules).events, matching);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      description: 'GoFood · Toko Contoh',
      amount: candidate.amount,
      matchedOrder: {
        service: 'GoFood',
        merchant: 'Toko Contoh',
        externalId: 'ORD-CONTOH-001',
      },
    });
    expect(events[0]?.evidence).toHaveLength(2);
    expect(summarizeEvents(events)[0]?.transactions).toBe(1);
  });

  it('Pisahkan tidak menambah Pengeluaran, pesanan Gojek tetap perkiraan, dan Urungkan mengembalikan kandidat', () => {
    const reports = [
      gopayReport({ description: 'PEMBAYARAN QRIS KEDAI LAIN' }),
      gojekReport({ description: 'Toko Contoh' }),
    ];
    const eventsAnalysis = analyzeEvents(reports, emptyRules());
    const candidate = analyzeMatching(reports, emptyRules()).candidates[0]!;
    const rules = withMatchDecision(
      emptyRules(),
      candidate.id,
      'separated',
      '2026-12-22T04:01:00.000Z',
    );

    const matching = analyzeMatching(reports, rules);

    expect(matching.candidates).toEqual([]);
    expect(matching.matchedPairs).toEqual([]);
    expect(matching.resolved).toHaveLength(1);
    expect(matching.resolved[0]?.decision).toBe('separated');
    expect(matching.estimates).toHaveLength(1);
    expect(matching.estimates[0]?.separated).toBe(true);
    expect(applyMatchesToEvents(eventsAnalysis.events, matching)).toEqual(eventsAnalysis.events);
    expect(summarizeEvents(eventsAnalysis.events)[0]?.transactions).toBe(1);

    const undone = analyzeMatching(reports, withoutMatchDecision(rules, candidate.id));
    expect(undone.resolved).toEqual([]);
    expect(undone.candidates).toHaveLength(1);
  });

  it('mengabaikan pesanan non-GoPay, jam yang terlalu jauh, dan tanggal berbeda', () => {
    const cashOrder = analyzeMatching(
      [
        gopayReport({ description: 'PEMBAYARAN QRIS TOKO CONTOH' }),
        gojekReport({ paymentMethod: 'Tunai' }),
      ],
      emptyRules(),
    );
    expect(cashOrder.candidates).toEqual([]);
    expect(cashOrder.matchedPairs).toEqual([]);
    expect(cashOrder.estimates).toHaveLength(1);

    const farOrder = analyzeMatching(
      [
        gopayReport({ time: '19:02', description: 'PEMBAYARAN QRIS TOKO CONTOH' }),
        gojekReport({ time: '23:30', description: 'Toko Contoh' }),
      ],
      emptyRules(),
    );
    expect(farOrder.candidates).toEqual([]);
    expect(farOrder.matchedPairs).toEqual([]);
    expect(farOrder.estimates).toHaveLength(1);

    const otherDate = analyzeMatching(
      [gopayReport({ date: '2026-12-12' }), gojekReport({ date: '2026-12-13' })],
      emptyRules(),
    );
    expect(otherDate.candidates).toEqual([]);
    expect(otherDate.matchedPairs).toEqual([]);
  });

  it('menormalkan jam AM/PM dan tidak mengarang selisih waktu bila jam tidak tersedia', () => {
    const amPm = analyzeMatching(
      [gopayReport({ time: '19:02' }), gojekReport({ time: '7:05 PM' })],
      emptyRules(),
    );
    expect(amPm.matchedPairs[0]?.reasons.timeDifferenceMinutes).toBe(3);

    const noTime = analyzeMatching(
      [gopayReport({ time: '' }), gojekReport({ time: '', description: 'Toko Contoh' })],
      emptyRules(),
    );
    expect(noTime.candidates).toHaveLength(1);
    expect(noTime.candidates[0]?.reasons.timeDifferenceMinutes).toBeNull();
    expect(noTime.matchedPairs).toEqual([]);
  });

  it('menghitung ulang otomatis saat salah satu sumber dihapus dan menyaring keputusan yatim', () => {
    const gopay = gopayReport({ description: 'PEMBAYARAN QRIS KEDAI LAIN' });
    const gojek = gojekReport({ description: 'Toko Contoh' });
    const candidate = analyzeMatching([gopay, gojek], emptyRules()).candidates[0]!;
    const rules = withMatchDecision(
      emptyRules(),
      candidate.id,
      'confirmed',
      '2026-12-22T04:02:00.000Z',
    );

    // Hapus laporan Gojek: nominal GoPay tetap menjadi satu Pengeluaran tanpa rincian Gojek.
    const afterGojekDelete = analyzeMatching([gopay], rules);
    expect(afterGojekDelete.matchedPairs).toEqual([]);
    expect(afterGojekDelete.candidates).toEqual([]);
    expect(afterGojekDelete.resolved).toEqual([]);
    expect(afterGojekDelete.orphanDecisionKeys).toEqual([candidate.id]);
    const gopayOnlyEvents = applyMatchesToEvents(
      analyzeEvents([gopay], rules).events,
      afterGojekDelete,
    );
    expect(gopayOnlyEvents).toHaveLength(1);
    expect(gopayOnlyEvents[0]?.description).toBe('PEMBAYARAN QRIS KEDAI LAIN');
    expect(gopayOnlyEvents[0]?.evidence).toHaveLength(1);

    // Hapus laporan GoPay: tidak ada Pengeluaran tersisa; pesanan Gojek kembali perkiraan.
    const afterGopayDelete = analyzeMatching([gojek], rules);
    expect(afterGopayDelete.matchedPairs).toEqual([]);
    expect(afterGopayDelete.candidates).toEqual([]);
    expect(afterGopayDelete.resolved).toEqual([]);
    expect(afterGopayDelete.estimates).toHaveLength(1);
    expect(afterGopayDelete.estimates[0]?.separated).toBe(false);
    expect(analyzeEvents([gojek], rules).events).toEqual([]);

    // Hapus keduanya: record keputusan yatim tidak tampil.
    const empty = analyzeMatching([], rules);
    expect(empty.resolved).toEqual([]);
    expect(empty.orphanDecisionKeys).toEqual([candidate.id]);
  });

  it('keputusan konfirmasi memilih satu dari beberapa kandidat dan menyisakan pesanan lain sebagai perkiraan', () => {
    const gopay = gopayReport({ description: 'PEMBAYARAN QRIS KEDAI LAIN' });
    const gojekA = gojekReport({
      key: 'gojek-a',
      fileName: 'riwayat-a.pdf',
      externalId: 'ORD-A',
      time: '19:05',
    });
    const gojekB = gojekReport({
      key: 'gojek-b',
      fileName: 'riwayat-b.pdf',
      externalId: 'ORD-B',
      time: '19:06',
    });
    const candidateA = analyzeMatching([gopay, gojekA, gojekB], emptyRules()).candidates.find(
      (item) => item.gojek.row.externalId === 'ORD-A',
    )!;
    const rules = withMatchDecision(
      emptyRules(),
      candidateA.id,
      'confirmed',
      '2026-12-22T04:03:00.000Z',
    );

    const matching = analyzeMatching([gopay, gojekA, gojekB], rules);

    expect(matching.matchedPairs).toHaveLength(1);
    expect(matching.matchedPairs[0]?.gojek.row.externalId).toBe('ORD-A');
    expect(matching.candidates).toEqual([]);
    expect(matching.estimates.map((item) => item.event.row.externalId)).toEqual(['ORD-B']);
  });
});
