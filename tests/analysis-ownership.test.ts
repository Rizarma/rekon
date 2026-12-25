import { describe, expect, it } from 'vitest';

import { parseBca } from '../src/adapters/bca';
import { analyzeEvents, type AnalysisReport, type CanonicalEvent } from '../src/analysis/events';
import { analyzeMatching, applyMatchesToEvents } from '../src/analysis/matching';
import {
  analyzeOwnership,
  emptyOwnershipAnalysis,
  withRememberedAccount,
  withTransferDecision,
  withoutRememberedAccount,
  withoutTransferDecision,
} from '../src/analysis/ownership';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type RowTransferDestination,
  type Statement,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';
import { bcaHeader, bcaRow, makePage } from './support/pages';

interface RowOptions {
  entryType?: MutationEntryType;
  pages?: number[];
  currency?: string;
  externalId?: string;
  paymentMethod?: string;
  service?: string;
  transferDestination?: RowTransferDestination;
}

function row(date: string, minor: number, description: string, options: RowOptions = {}): Row {
  return {
    date,
    description,
    kind: minor >= 0 ? 'credit' : 'debit',
    ...(options.entryType ? { entryType: options.entryType } : {}),
    amount: money(minor, options.currency ?? 'IDR'),
    ...(options.externalId ? { externalId: options.externalId } : {}),
    ...(options.paymentMethod ? { paymentMethod: options.paymentMethod } : {}),
    ...(options.service ? { service: options.service } : {}),
    ...(options.transferDestination ? { transferDestination: options.transferDestination } : {}),
    pages: options.pages ?? [1],
  };
}

function statement(rows: Row[], overrides: Partial<Statement> = {}): Statement {
  return {
    provider: 'BCA',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    account: 'Rekening Contoh A',
    period: { months: ['2026-12'], raw: 'DESEMBER 2026' },
    rows,
    warnings: [],
    ...overrides,
  };
}

function report(key: string, fileName: string, statements: Statement[]): AnalysisReport {
  const result: ImportResult = {
    fileName,
    status: 'ok',
    statements,
    warnings: [],
    pageCount: 5,
    fingerprint: key.padEnd(64, '1').slice(0, 64),
    pageFingerprints: ['1'.repeat(64)],
  };
  return { key, id: result.fingerprint ?? key, result };
}

function canonicalEvents(reports: AnalysisReport[], rules: Rules = emptyRules()): CanonicalEvent[] {
  return applyMatchesToEvents(
    analyzeEvents(reports, rules).events,
    analyzeMatching(reports, rules),
  );
}

function baseSourceReport(description = 'TRANSFER KE REKENING CONTOH B'): AnalysisReport {
  return report('sumber', 'contoh-mutasi-utama-des.pdf', [
    statement([
      row('2026-12-10', -50_000_000, description, {
        entryType: 'transfer',
        pages: [5],
      }),
      row('2026-12-10', -250_000, 'BIAYA ADMINISTRASI TRANSFER', {
        entryType: 'fee',
        pages: [5],
      }),
    ]),
  ]);
}

function destinationReport(): AnalysisReport {
  return report('tujuan', 'contoh-mutasi-tujuan-des.pdf', [
    statement(
      [
        row('2026-12-10', 50_000_000, 'TRANSFER MASUK DARI REKENING CONTOH A', {
          entryType: 'transfer',
          pages: [2],
        }),
      ],
      { provider: 'SeaBank', variant: 'rekening-tabungan', account: 'Rekening Contoh B' },
    ),
  ]);
}

describe('analisis ownership — transfer internal dan Dana belum terlacak #11', () => {
  it('menampilkan transfer keluar tanpa laporan tujuan sebagai perlu ditinjau, bukan Pengeluaran, dan memisahkan biaya admin', () => {
    const events = canonicalEvents([baseSourceReport()]);
    const analysis = analyzeOwnership(events, emptyRules());

    expect(analysis.candidates).toHaveLength(1);
    const candidate = analysis.candidates[0]!;
    expect(candidate).toMatchObject({
      sourceLabel: 'BCA · Rekening Contoh A',
      destinationLabel: 'REKENING CONTOH B',
      canRemember: false,
      state: 'pending',
    });
    expect(candidate.rememberDisabledReason).toBe(
      'Identitas rekening tujuan belum bisa dipastikan. Kemiripan nama saja belum cukup untuk mengingat rekening ini.',
    );
    expect(analysis.classifications[candidate.id]).toBe('needs-review');
    expect(analysis.internalTransfers).toEqual([]);
    expect(analysis.untracked).toEqual([]);
    expect(candidate.relatedFees).toHaveLength(1);
    expect(candidate.relatedFees[0]?.description).toBe('BIAYA ADMINISTRASI TRANSFER');
    expect(analysis.classifications[candidate.relatedFees[0]?.id ?? '']).toBe('expense');
  });

  it('hanya mengizinkan Ingat rekening tujuan bila identitas tujuan pasti', () => {
    const certain = analyzeOwnership(
      canonicalEvents([baseSourceReport('TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B')]),
      emptyRules(),
    ).candidates[0]!;
    expect(certain.canRemember).toBe(true);
    expect(certain.destinationExternalId).toBe('REK-CONTOH-02');
    expect(certain.destinationLabel).toContain('REK-CONTOH-02');
    expect(certain.rememberDisabledReason).toBeUndefined();

    const similarOnly = analyzeOwnership(
      canonicalEvents([baseSourceReport('TRANSFER KE REKENING CONTOH B')]),
      emptyRules(),
    ).candidates[0]!;
    expect(similarOnly.canRemember).toBe(false);
    expect(similarOnly.destinationExternalId).toBeUndefined();

    const noOp = withRememberedAccount(emptyRules(), similarOnly, '2026-12-22T06:00:00.000Z');
    expect(noOp).toEqual(emptyRules());
  });

  it('mendukung Tandai sekali, Bukan transfer internal, dan Urungkan', () => {
    const events = canonicalEvents([baseSourceReport()]);
    const initial = analyzeOwnership(events, emptyRules());
    const candidate = initial.candidates[0]!;

    const internalRules = withTransferDecision(
      emptyRules(),
      candidate.id,
      'internal-once',
      '2026-12-22T06:01:00.000Z',
    );
    const internal = analyzeOwnership(events, internalRules);
    expect(internal.candidates).toEqual([]);
    expect(internal.classifications[candidate.id]).toBe('internal-transfer');
    expect(internal.internalTransfers.map((event) => event.id)).toEqual([candidate.id]);
    expect(internal.resolved).toHaveLength(1);
    expect(internal.resolved[0]).toMatchObject({
      key: candidate.id,
      decision: 'internal-once',
      canUndo: true,
    });
    expect(internal.classifications[candidate.relatedFees[0]?.id ?? '']).toBe('expense');

    const notInternalRules = withTransferDecision(
      emptyRules(),
      candidate.id,
      'not-internal',
      '2026-12-22T06:02:00.000Z',
    );
    const notInternal = analyzeOwnership(events, notInternalRules);
    expect(notInternal.candidates).toEqual([]);
    expect(notInternal.classifications[candidate.id]).toBe('expense');
    expect(notInternal.internalTransfers).toEqual([]);
    expect(notInternal.resolved[0]).toMatchObject({
      key: candidate.id,
      decision: 'not-internal',
      canUndo: true,
    });

    const undone = analyzeOwnership(events, withoutTransferDecision(internalRules, candidate.id));
    expect(undone.resolved).toEqual([]);
    expect(undone.candidates).toHaveLength(1);
    expect(undone.classifications[candidate.id]).toBe('needs-review');
  });

  it('Ingat rekening tujuan memindahkan semua transfer ke identitas sama ke riwayat, dan Lupakan mengembalikannya tanpa mengubah Tandai sekali', () => {
    const reports = [
      report('sumber', 'contoh-mutasi-utama-des.pdf', [
        statement([
          row('2026-12-10', -50_000_000, 'TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B', {
            entryType: 'transfer',
          }),
          row('2026-12-11', -30_000_000, 'TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B', {
            entryType: 'transfer',
          }),
          row('2026-12-12', -20_000_000, 'TRANSFER KE REK-LAIN-03 A/N REKENING CONTOH C', {
            entryType: 'transfer',
          }),
        ]),
      ]),
    ];
    const events = canonicalEvents(reports);
    const initial = analyzeOwnership(events, emptyRules());
    expect(initial.candidates).toHaveLength(3);
    const [first, second, other] = initial.candidates;
    expect(first?.destinationExternalId).toBe('REK-CONTOH-02');
    expect(second?.destinationExternalId).toBe('REK-CONTOH-02');
    expect(other?.destinationExternalId).toBe('REK-LAIN-03');

    const onceRules: Rules = withTransferDecision(
      emptyRules(),
      first?.id ?? '',
      'internal-once',
      '2026-12-22T06:03:00.000Z',
    );
    const rememberedRules: Rules = withRememberedAccount(
      onceRules,
      second!,
      '2026-12-22T06:04:00.000Z',
    );
    const remembered = analyzeOwnership(events, rememberedRules);
    expect(remembered.candidates.map((item) => item.id)).toEqual([other?.id]);
    expect(remembered.classifications[first?.id ?? '']).toBe('internal-transfer');
    expect(remembered.classifications[second?.id ?? '']).toBe('internal-transfer');
    expect(remembered.resolved.map((item) => [item.key, item.decision])).toEqual([
      [second?.id, 'internal-remembered'],
      [first?.id, 'internal-once'],
    ]);
    const rule = remembered.rememberedAccounts[0];
    expect(rule).toMatchObject({
      identityKey: 'acct:REK-CONTOH-02',
      sourceExternalId: 'REK-CONTOH-02',
      label: expect.stringContaining('REK-CONTOH-02'),
    });
    expect(rule?.affectedEventIds).toEqual([second?.id]);
    expect(remembered.resolved.find((item) => item.key === second?.id)).toMatchObject({
      canUndo: false,
      rememberedRuleId: rule?.id,
    });

    const afterForget = analyzeOwnership(
      events,
      withoutRememberedAccount(rememberedRules, rule?.id ?? ''),
    );
    expect(afterForget.rememberedAccounts).toEqual([]);
    expect(afterForget.candidates.map((item) => item.id).sort()).toEqual(
      [second?.id, other?.id].sort(),
    );
    expect(afterForget.classifications[first?.id ?? '']).toBe('internal-transfer');
    expect(afterForget.resolved.map((item) => [item.key, item.decision])).toEqual([
      [first?.id, 'internal-once'],
    ]);
  });

  it('mempertahankan kedua sisi transfer saat laporan tujuan diimpor belakangan dan tidak menghapus keputusan lama', () => {
    const source = baseSourceReport();
    const eventsSourceOnly = canonicalEvents([source]);
    const candidate = analyzeOwnership(eventsSourceOnly, emptyRules()).candidates[0]!;
    const decidedRules = withTransferDecision(
      emptyRules(),
      candidate.id,
      'internal-once',
      '2026-12-22T06:05:00.000Z',
    );

    const eventsWithDestination = canonicalEvents([source, destinationReport()]);
    const paired = analyzeOwnership(eventsWithDestination, decidedRules);

    expect(paired.candidates).toEqual([]);
    expect(paired.pairs).toHaveLength(1);
    expect(paired.internalTransfers).toHaveLength(2);
    expect(paired.untracked).toEqual([]);
    const debit = paired.internalTransfers.find((event) => event.kind === 'debit');
    const credit = paired.internalTransfers.find((event) => event.kind === 'credit');
    expect(debit?.description).toBe('TRANSFER KE REKENING CONTOH B');
    expect(debit?.evidence[0]).toMatchObject({
      fileName: 'contoh-mutasi-utama-des.pdf',
      pages: [5],
    });
    expect(credit?.description).toBe('TRANSFER MASUK DARI REKENING CONTOH A');
    expect(credit?.evidence[0]).toMatchObject({
      fileName: 'contoh-mutasi-tujuan-des.pdf',
      pages: [2],
    });
    expect(paired.resolved).toHaveLength(1);
    expect(paired.resolved[0]?.key).toBe(candidate.id);
    expect(paired.classifications[candidate.relatedFees[0]?.id ?? '']).toBe('expense');

    const automatic = analyzeOwnership(eventsWithDestination, emptyRules());
    expect(automatic.pairs).toHaveLength(1);
    expect(automatic.internalTransfers).toHaveLength(2);
    expect(automatic.candidates).toEqual([]);
  });

  it('memisahkan tarik tunai dan top-up dompet tanpa rincian sebagai Dana belum terlacak, serta menyatukan kedua sisi saat laporan dompet tersedia', () => {
    const bank = report('bank', 'rekening-bank.pdf', [
      statement([
        row('2026-12-10', -20_000_000, 'TARIK TUNAI ATM', { entryType: 'other' }),
        row('2026-12-11', -10_000_000, 'TOP UP GOPAY', { entryType: 'topup' }),
        row('2026-12-11', -250_000, 'BIAYA ADMINISTRASI TOP UP', { entryType: 'fee' }),
      ]),
    ]);
    const withoutWallet = canonicalEvents([bank]);
    const untracked = analyzeOwnership(withoutWallet, emptyRules());

    expect(untracked.untracked.map((event) => event.description)).toEqual([
      'TARIK TUNAI ATM',
      'TOP UP GOPAY',
    ]);
    expect(untracked.candidates).toEqual([]);
    expect(untracked.internalTransfers).toEqual([]);
    for (const event of untracked.untracked) {
      expect(untracked.classifications[event.id]).toBe('untracked');
    }
    const fee = withoutWallet.find((event) => event.description === 'BIAYA ADMINISTRASI TOP UP');
    expect(fee ? untracked.classifications[fee.id] : undefined).toBe('expense');

    const wallet = report('dompet', 'dompet-contoh.pdf', [
      statement(
        [
          row('2026-12-11', 10_000_000, 'TOP UP DARI BANK', {
            entryType: 'topup',
            pages: [1],
          }),
        ],
        { provider: 'GoPay', variant: 'dompet-digital', account: 'GoPay Saldo' },
      ),
    ]);
    const withWallet = canonicalEvents([bank, wallet]);
    const paired = analyzeOwnership(withWallet, emptyRules());
    expect(paired.untracked.map((event) => event.description)).toEqual(['TARIK TUNAI ATM']);
    expect(paired.internalTransfers.map((event) => event.description).sort()).toEqual([
      'TOP UP DARI BANK',
      'TOP UP GOPAY',
    ]);
    expect(paired.pairs).toHaveLength(1);
    expect(paired.candidates).toEqual([]);
    const walletFee = withWallet.find((event) => event.description === 'BIAYA ADMINISTRASI TOP UP');
    expect(walletFee ? paired.classifications[walletFee.id] : undefined).toBe('expense');
  });

  it('tidak menjadikan pembelian biasa atau biaya admin sebagai kandidat transfer', () => {
    const reports = [
      report('belanja', 'belanja.pdf', [
        statement([
          row('2026-12-10', -5_000_000, 'PEMBELIAN KEDAI CONTOH', { entryType: 'payment' }),
          row('2026-12-10', -250_000, 'BIAYA ADMINISTRASI', { entryType: 'fee' }),
        ]),
      ]),
    ];
    const events = canonicalEvents(reports);
    const analysis = analyzeOwnership(events, emptyRules());

    expect(analysis.candidates).toEqual([]);
    expect(analysis.untracked).toEqual([]);
    for (const event of events) {
      expect(analysis.classifications[event.id]).toBe('expense');
    }
  });

  it('mengenali BCA VA (kode perusahaan + nomor pelanggan) agar OVO Nabung bisa diingat lintas tanggal tanpa mencampur nomor lain', () => {
    const reports = [
      report('bca-va', 'bca-va-sintetis.pdf', [
        statement([
          row(
            '2026-01-01',
            -10_000_000,
            'TRSF E-BANKING DB 0101/FTFVA/WS95271 70001/GO-PAY TOPUP 081200000000',
            {
              transferDestination: {
                kind: 'virtual-account',
                label: '70001/GO-PAY TOPUP 081200000000',
                externalId: 'VA:70001:081200000000',
              },
            },
          ),
          row(
            '2026-01-01',
            -10_000_000,
            'TRSF E-BANKING DB 0101/FTFVA/WS95271 39358/OVO NABUNG 081200000000',
            {
              transferDestination: {
                kind: 'virtual-account',
                label: '39358/OVO NABUNG 081200000000',
                externalId: 'VA:39358:081200000000',
              },
            },
          ),
          row(
            '2026-01-15',
            -25_000_000,
            'TRSF E-BANKING DB 1501/FTFVA/WS95271 39358/OVO NABUNG 081200000000',
            {
              transferDestination: {
                kind: 'virtual-account',
                label: '39358/OVO NABUNG 081200000000',
                externalId: 'VA:39358:081200000000',
              },
            },
          ),
          row(
            '2026-01-16',
            -15_000_000,
            'TRSF E-BANKING DB 1601/FTFVA/WS95271 39358/OVO NABUNG 081399999999',
            {
              transferDestination: {
                kind: 'virtual-account',
                label: '39358/OVO NABUNG 081399999999',
                externalId: 'VA:39358:081399999999',
              },
            },
          ),
          row('2026-01-17', -5_000_000, 'TRSF E-BANKING DB 1701/FTFVA/WS95271 39358/OVO NABUNG', {
            transferDestination: {
              kind: 'virtual-account',
              label: '39358/OVO NABUNG',
            },
          }),
          row(
            '2026-01-18',
            -7_500_000,
            'TRSF E-BANKING DB 1801/FTFVA/WS95271 12345/CONTOH TAGIHAN 081200000000',
            {
              transferDestination: {
                kind: 'virtual-account',
                label: '12345/CONTOH TAGIHAN 081200000000',
                externalId: 'VA:12345:081200000000',
              },
            },
          ),
        ]),
      ]),
    ];

    const events = canonicalEvents(reports);
    const initial = analyzeOwnership(events, emptyRules());

    // GoPay TOPUP langsung menjadi Dana belum terlacak saat laporan GoPay belum ada.
    expect(initial.untracked.map((event) => event.description)).toEqual([
      'TRSF E-BANKING DB 0101/FTFVA/WS95271 70001/GO-PAY TOPUP 081200000000',
    ]);

    const ovoOwn1 = initial.candidates.find((item) => item.event.date === '2026-01-01')!;
    const ovoOwn2 = initial.candidates.find((item) => item.event.date === '2026-01-15')!;
    const ovoOther = initial.candidates.find((item) => item.event.date === '2026-01-16')!;
    const ovoNoCustomer = initial.candidates.find((item) => item.event.date === '2026-01-17')!;
    const vaBiller = initial.candidates.find((item) => item.event.date === '2026-01-18')!;

    expect(ovoOwn1).toMatchObject({
      canRemember: true,
      destinationKind: 'virtual-account',
      destinationExternalId: 'VA:39358:081200000000',
      destinationLabel: '39358/OVO NABUNG 081200000000',
    });
    expect(ovoOwn2.destinationKey).toBe(ovoOwn1.destinationKey);
    expect(ovoOther.destinationKey).not.toBe(ovoOwn1.destinationKey);
    expect(ovoNoCustomer.canRemember).toBe(false);
    expect(ovoNoCustomer.destinationKind).toBe('virtual-account');
    expect(vaBiller).toMatchObject({
      destinationKind: 'virtual-account',
      destinationExternalId: 'VA:12345:081200000000',
      destinationLabel: '12345/CONTOH TAGIHAN 081200000000',
    });

    const rememberedRules = withRememberedAccount(
      emptyRules(),
      ovoOwn1,
      '2026-01-20T08:00:00.000Z',
    );
    const afterRemember = analyzeOwnership(events, rememberedRules);

    expect(afterRemember.classifications[ovoOwn1.id]).toBe('internal-transfer');
    expect(afterRemember.classifications[ovoOwn2.id]).toBe('internal-transfer');
    // Nomor pelanggan lain tetap perlu ditinjau.
    expect(afterRemember.classifications[ovoOther.id]).toBe('needs-review');
    expect(afterRemember.classifications[ovoNoCustomer.id]).toBe('needs-review');
  });

  it('mengenali virtual account dari penyedia non-BCA lewat metadata adapter ternormalisasi', () => {
    const reports = [
      report('seabank', 'contoh-seabank.pdf', [
        statement(
          [
            row('2026-12-18', -12_000_000, 'TRANSFER VA CONTOH BILLER', {
              entryType: 'transfer',
              transferDestination: {
                kind: 'virtual-account',
                label: 'CONTOH BILLER 081200000000',
                externalId: 'VA:SB:081200000000',
              },
            }),
          ],
          { provider: 'SeaBank', variant: 'rekening-tabungan', account: 'Rekening Contoh B' },
        ),
      ]),
    ];

    const candidate = analyzeOwnership(canonicalEvents(reports), emptyRules()).candidates[0]!;
    expect(candidate).toMatchObject({
      destinationKind: 'virtual-account',
      destinationLabel: 'CONTOH BILLER 081200000000',
      destinationExternalId: 'VA:SB:081200000000',
      canRemember: true,
    });
  });

  it('menyelesaikan Dana belum terlacak secara eksplisit dan pairing tetap menang saat kredit cocok diimpor', () => {
    const bank = report('bank', 'rekening-bank.pdf', [
      statement([
        row('2026-12-09', -20_000_000, 'TARIK TUNAI ATM', { entryType: 'other' }),
        row('2026-12-11', -10_000_000, 'TOP UP GOPAY', { entryType: 'topup' }),
      ]),
    ]);
    const events = canonicalEvents([bank]);
    const initial = analyzeOwnership(events, emptyRules());
    expect(initial.untrackedCandidates.map((candidate) => candidate.kind)).toEqual([
      'cash-withdrawal',
      'wallet-topup',
    ]);
    const cash = initial.untrackedCandidates.find(
      (candidate) => candidate.kind === 'cash-withdrawal',
    )!;
    const topup = initial.untrackedCandidates.find(
      (candidate) => candidate.kind === 'wallet-topup',
    )!;

    const withdrawalRules = withTransferDecision(
      emptyRules(),
      cash.id,
      'withdrawal',
      '2026-12-22T06:10:00.000Z',
    );
    const afterWithdrawal = analyzeOwnership(events, withdrawalRules);
    expect(afterWithdrawal.classifications[cash.id]).toBe('withdrawal');
    expect('withdrawals' in afterWithdrawal).toBe(false);
    expect(afterWithdrawal.untracked.map((event) => event.id)).toEqual([topup.id]);
    expect(afterWithdrawal.untrackedCandidates.map((candidate) => candidate.id)).toEqual([
      topup.id,
    ]);
    expect(afterWithdrawal.resolvedUntracked).toMatchObject([
      { key: cash.id, decision: 'withdrawal', canUndo: true },
    ]);

    const internalRules = withTransferDecision(
      withdrawalRules,
      topup.id,
      'internal-once',
      '2026-12-22T06:11:00.000Z',
    );
    const afterInternal = analyzeOwnership(events, internalRules);
    expect(afterInternal.classifications[topup.id]).toBe('internal-transfer');
    expect(afterInternal.untracked).toEqual([]);
    expect(afterInternal.untrackedCandidates).toEqual([]);
    expect(afterInternal.transfers.find((candidate) => candidate.id === topup.id)).toMatchObject({
      state: 'internal-once',
      destinationLabel: 'GOPAY',
    });
    expect(afterInternal.resolvedUntracked).toHaveLength(2);

    const spendingRules = withTransferDecision(
      emptyRules(),
      cash.id,
      'not-internal',
      '2026-12-22T06:12:00.000Z',
    );
    const afterSpending = analyzeOwnership(events, spendingRules);
    expect(afterSpending.classifications[cash.id]).toBe('expense');
    expect(afterSpending.resolvedUntracked[0]).toMatchObject({
      key: cash.id,
      decision: 'not-internal',
      canUndo: true,
    });

    const wallet = report('dompet', 'dompet-contoh.pdf', [
      statement(
        [
          row('2026-12-11', 10_000_000, 'TOP UP DARI BANK', {
            entryType: 'topup',
            pages: [1],
          }),
        ],
        { provider: 'GoPay', variant: 'dompet-digital', account: 'GoPay Saldo' },
      ),
    ]);
    const pairedEvents = canonicalEvents([bank, wallet]);
    const topupSpendingRules = withTransferDecision(
      emptyRules(),
      topup.id,
      'not-internal',
      '2026-12-22T06:13:00.000Z',
    );
    const paired = analyzeOwnership(pairedEvents, topupSpendingRules);
    expect(paired.classifications[topup.id]).toBe('internal-transfer');
    expect(paired.pairs).toHaveLength(1);
    expect(paired.untrackedCandidates.some((candidate) => candidate.id === topup.id)).toBe(false);

    const restored = analyzeOwnership(events, topupSpendingRules);
    expect(restored.classifications[topup.id]).toBe('expense');
    expect(restored.resolvedUntracked[0]).toMatchObject({
      key: topup.id,
      decision: 'not-internal',
    });
  });

  it('menghubungkan parseBca langsung ke analyzeEvents dan analyzeOwnership untuk virtual account', () => {
    const page = makePage(1, [
      ...bcaHeader(1, 1),
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(
        672,
        '02/01/2026',
        'TRSF E-BANKING DB 0201/FTFVA/WS95271 39358/OVO NABUNG 081200000000',
        {
          debit: '100,000.00',
          balance: '900,000.00',
        },
      ),
      bcaRow(658, '31/01/2026', 'SALDO AKHIR', { balance: '900,000.00' }),
    ]);
    const parsedStatements = parseBca([page]);
    const bcaReport = report('bca-e2e', 'contoh-bca-e2e.pdf', parsedStatements);
    const analysis = analyzeOwnership(canonicalEvents([bcaReport]), emptyRules());

    expect(analysis.candidates).toHaveLength(1);
    expect(analysis.candidates[0]).toMatchObject({
      destinationKind: 'virtual-account',
      destinationLabel: '39358/OVO NABUNG 081200000000',
      destinationExternalId: 'VA:39358:081200000000',
      canRemember: true,
    });
  });

  it('menyediakan emptyOwnershipAnalysis yang setara dengan hasil analisis kosong', () => {
    expect(emptyOwnershipAnalysis()).toEqual(analyzeOwnership([], emptyRules()));
  });
});
