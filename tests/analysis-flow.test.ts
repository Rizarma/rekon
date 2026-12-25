import { describe, expect, it } from 'vitest';

import { analyzeEvents, type AnalysisReport } from '../src/analysis/events';
import { analyzeFlow, type FlowAnalysisInput } from '../src/analysis/flow';
import { analyzeOwnership, withTransferDecision } from '../src/analysis/ownership';
import {
  money,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
} from '../src/model';
import { emptyRules, type Rules } from '../src/store';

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

function analyze(reports: AnalysisReport[], partial: Partial<FlowAnalysisInput> = {}) {
  const rules = partial.rules ?? emptyRules();
  const events = analyzeEvents(reports, rules).events;
  const ownership = analyzeOwnership(events, rules);
  const map = analyzeFlow({
    events,
    rules,
    ownership,
    reports,
    month: '2026-12',
    currency: 'IDR',
    project: 'semua',
    ...partial,
  });
  return { events, ownership, map, rules };
}

function baseReports(): AnalysisReport[] {
  return [
    report('a', 'rekening-a', [
      statement([
        row('2026-12-01', rp(8_000_000), 'GAJI SINTETIS', 'transfer', { pages: [1] }),
        row('2026-12-06', -rp(45_000), 'KOPI KEDAI CONTOH', 'payment', { pages: [2] }),
        row('2026-12-07', -rp(2_500), 'BIAYA ADMINISTRASI', 'fee', { pages: [3] }),
        row(
          '2026-12-10',
          -rp(500_000),
          'TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B',
          'transfer',
          { pages: [4] },
        ),
        row('2026-12-15', -rp(200_000), 'TARIK TUNAI ATM', 'other', { pages: [5] }),
      ]),
    ]),
    report('b', 'rekening-b', [
      statement(
        [
          row('2026-12-10', rp(500_000), 'TRANSFER MASUK DARI REKENING CONTOH A', 'transfer', {
            pages: [1],
          }),
        ],
        { account: 'Rekening Contoh B' },
      ),
    ]),
  ];
}

describe('Peta aliran dana #14: simpul, jalur, dan bukti', () => {
  it('menyusun tiga kolom simpul dan jalur keluar-masuk tanpa menggandakan Pengeluaran atau Transfer internal', () => {
    const { map } = analyze(baseReports());

    expect(map.hasFlows).toBe(true);
    const incomeNode = map.nodes.find(
      (node) => node.kind === 'external-in' && node.label === 'Income',
    );
    expect(incomeNode).toMatchObject({ column: 0, label: 'Income' });
    const accountA = map.nodes.find((node) => node.label === 'Rekening Contoh A');
    const accountB = map.nodes.find((node) => node.label === 'Rekening Contoh B');
    expect(accountA).toMatchObject({ kind: 'account', column: 1, mixedFunding: false });
    expect(accountB).toMatchObject({ kind: 'account', column: 1 });
    expect(accountA?.sublabel).toContain('+Rp8.000.000,00');
    const categoryNode = map.nodes.find((node) => node.label === 'Food & dining');
    expect(categoryNode).toMatchObject({
      kind: 'category',
      column: 2,
      amountMinor: BigInt(rp(45_000)),
    });
    const targetKinds = map.nodes.filter((node) => node.column === 2).map((node) => node.kind);
    expect(targetKinds).toContain('untracked');
    expect(targetKinds).toContain('interest-fee');

    const internal = map.links.filter((link) => link.kind === 'internal-transfer');
    expect(internal).toHaveLength(1);
    expect(internal[0]).toMatchObject({
      fromNodeId: accountA?.id,
      toNodeId: accountB?.id,
      amountMinor: BigInt(rp(500_000)),
      transactionCount: 1,
      mixedFunding: false,
    });
    expect(internal[0]?.roleNote).toBe(
      'Internal transfer paths show money moving between your own accounts or wallets. The transfer amount does not add to combined Spending.',
    );
    expect(internal[0]?.transactions[0]?.evidence[0]?.fileName).toBe('contoh-rekening-a.pdf');
    expect(internal[0]?.transactions[0]?.evidenceIncoming?.[0]?.fileName).toBe(
      'contoh-rekening-b.pdf',
    );

    const expense = map.links.filter((link) => link.kind === 'expense');
    expect(expense).toHaveLength(1);
    expect(expense[0]).toMatchObject({
      fromNodeId: accountA?.id,
      toNodeId: categoryNode?.id,
      amountMinor: BigInt(rp(45_000)),
      transactionCount: 1,
    });
    expect(expense[0]?.transactions[0]).toMatchObject({
      date: '2026-12-06',
      direction: 'out',
      amountMinor: BigInt(rp(45_000)),
    });
    expect(expense[0]?.transactions[0]?.evidence[0]?.pages).toEqual([2]);

    // Pengeluaran = belanja Rp45.000 + biaya admin Rp2.500; transfer internal Rp500.000 terpisah.
    expect(map.metrics.expenseMinor).toBe(BigInt(rp(47_500)));
    expect(map.metrics.internalTransferMinor).toBe(BigInt(rp(500_000)));
    expect(map.metrics.expenseMinor).not.toBe(BigInt(rp(45_000) + rp(500_000) + rp(2_500)));
    expect(expense.every((link) => link.kind !== 'expense' || link.amountMinor > 0n)).toBe(true);

    // Tidak ada simpul atau jalur tanpa nominal dan bukti.
    expect(map.links.every((link) => link.amountMinor > 0n && link.transactions.length > 0)).toBe(
      true,
    );
    expect(map.nodes.every((node) => node.amountMinor > 0n)).toBe(true);
    expect(map.nodes.map((node) => node.column)).toContain(0);
    expect(map.nodes.map((node) => node.column)).toContain(1);
    expect(map.nodes.map((node) => node.column)).toContain(2);
  });

  it('menandai Dana bercampur saat beberapa top-up mendahului satu pembelian tanpa mengklaim top-up tertentu membiayai pesanan', () => {
    const reports = [
      report('bank', 'bank-desember', [
        statement([
          row('2026-12-01', -rp(100_000), 'TRANSFER KE REK-GOPAY-01 A/N DOMPET CONTOH', 'transfer'),
          row('2026-12-02', -rp(150_000), 'TRANSFER KE REK-GOPAY-01 A/N DOMPET CONTOH', 'transfer'),
          row('2026-12-03', -rp(200_000), 'TRANSFER KE REK-GOPAY-01 A/N DOMPET CONTOH', 'transfer'),
        ]),
      ]),
      report('gopay', 'dompet-desember', [
        statement(
          [
            row('2026-12-01', rp(100_000), 'TOP UP DARI BANK CONTOH', 'topup'),
            row('2026-12-02', rp(150_000), 'TOP UP DARI BANK CONTOH', 'topup'),
            row('2026-12-03', rp(200_000), 'TOP UP DARI BANK CONTOH', 'topup'),
            row('2026-12-05', -rp(78_500), 'GOFOOD KEDAI CONTOH', 'payment', { pages: [4] }),
          ],
          {
            provider: 'GoPay',
            variant: 'dompet-digital',
            account: 'Dompet Contoh',
          },
        ),
      ]),
    ];
    const { map } = analyze(reports);
    const wallet = map.nodes.find((node) => node.label === 'Dompet Contoh');
    expect(wallet).toMatchObject({ kind: 'account', mixedFunding: true });
    expect(map.metrics.mixedFundingAccountCount).toBe(1);

    const internal = map.links.filter((link) => link.kind === 'internal-transfer');
    expect(internal).toHaveLength(1);
    expect(internal[0]).toMatchObject({
      amountMinor: BigInt(rp(450_000)),
      transactionCount: 3,
      toNodeId: wallet?.id,
    });
    expect(internal[0]?.transactions).toHaveLength(3);

    const expense = map.links.filter((link) => link.kind === 'expense');
    expect(expense).toHaveLength(1);
    expect(expense[0]).toMatchObject({
      fromNodeId: wallet?.id,
      amountMinor: BigInt(rp(78_500)),
      transactionCount: 1,
      mixedFunding: true,
    });
    expect(expense[0]?.uncertaintyNote).toBe(
      'Funds from several sources are mixed in this account. The available evidence is not enough to determine which source funded a specific purchase.',
    );
    expect(expense[0]?.fundingContext?.map((item) => item.amountMinor)).toEqual([
      BigInt(rp(100_000)),
      BigInt(rp(150_000)),
      BigInt(rp(200_000)),
    ]);
    expect(expense[0]?.fundingSummary).toContain('Context:');
    expect(expense[0]?.fundingSummary).toContain('3 incoming transfers/top-ups');

    // Tidak ada jalur langsung dari Pemasukan/top-up ke pesanan atau Kategori.
    expect(map.links.some((link) => link.kind === 'income')).toBe(false);
    expect(
      map.links.some(
        (link) => link.toNodeId.startsWith('category:') && !link.fromNodeId.startsWith('account:'),
      ),
    ).toBe(false);
    expect(map.metrics.expenseMinor).toBe(BigInt(rp(78_500)));
    expect(map.links.find((link) => link.kind === 'expense')?.transactions[0]?.amountMinor).toBe(
      BigInt(rp(78_500)),
    );
    expect(map.nodes.some((node) => node.label === 'GoFood' || node.label.includes('Kedai'))).toBe(
      false,
    );
  });

  it('menyaring tujuan belanja sesuai Penanda proyek tanpa menghapus rekening, Pemasukan, dan transfer internal', () => {
    const reports = [
      report('a', 'rekening-a', [
        statement([
          row('2026-12-01', rp(8_000_000), 'GAJI SINTETIS', 'transfer'),
          row('2026-12-06', -rp(45_000), 'KOPI PROYEK A', 'payment'),
          row('2026-12-07', -rp(25_000), 'KOPI PRIBADI', 'payment'),
          row('2026-12-15', -rp(200_000), 'TARIK TUNAI ATM', 'other'),
          row(
            '2026-12-20',
            -rp(100_000),
            'TRANSFER KE REK-CONTOH-02 A/N REKENING CONTOH B',
            'transfer',
          ),
        ]),
      ]),
      report('b', 'rekening-b', [
        statement(
          [row('2026-12-20', rp(100_000), 'TRANSFER MASUK DARI REKENING CONTOH A', 'transfer')],
          { account: 'Rekening Contoh B' },
        ),
      ]),
    ];
    const events = analyzeEvents(reports, emptyRules()).events;
    const tagged = events.find((event) => event.description === 'KOPI PROYEK A')!;
    const rules: Rules = {
      ...emptyRules(),
      projectTags: { [tagged.id]: 'Proyek Contoh A' },
      projectTagNames: ['Proyek Contoh A'],
    };
    const ownership = analyzeOwnership(events, rules);
    const common = { events, rules, ownership, reports, month: '2026-12', currency: 'IDR' };
    const all = analyzeFlow({ ...common, project: 'semua' });
    const filtered = analyzeFlow({ ...common, project: 'Proyek Contoh A' });

    expect(all.links.filter((link) => link.kind === 'expense')).toHaveLength(1);
    expect(all.links.find((link) => link.kind === 'untracked')).toBeDefined();
    expect(filtered.links.filter((link) => link.kind === 'expense')).toHaveLength(1);
    const filteredExpense = filtered.links.find((link) => link.kind === 'expense');
    expect(filteredExpense?.amountMinor).toBe(BigInt(rp(45_000)));
    expect(filteredExpense?.transactions.map((item) => item.id)).toEqual([tagged.id]);
    expect(filtered.metrics.expenseMinor).toBe(BigInt(rp(45_000)));
    expect(filtered.links.some((link) => link.kind === 'internal-transfer')).toBe(true);
    expect(filtered.links.some((link) => link.kind === 'income')).toBe(true);
    expect(filtered.links.some((link) => link.kind === 'untracked')).toBe(false);
    expect(filtered.links.some((link) => link.kind === 'needs-review')).toBe(false);
    expect(filtered.links.some((link) => link.kind === 'principal-repayment')).toBe(false);
    const categoryNodes = filtered.nodes.filter((node) => node.kind === 'category');
    expect(categoryNodes.map((node) => node.label)).toEqual(['Food & dining']);
    expect(filtered.nodes.some((node) => node.kind === 'untracked')).toBe(false);
  });

  it('memisahkan mata uang tanpa konversi dan mengembalikan peta kosong untuk bulan tanpa transaksi', () => {
    const reports = [
      report('idr', 'idr', [
        statement([row('2026-12-06', -rp(45_000), 'KOPI KEDAI CONTOH', 'payment')]),
      ]),
      report('usd', 'usd', [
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
      ]),
    ];
    const { events, ownership, rules } = analyze(reports);
    const common = { events, rules, ownership, reports, month: '2026-12', project: 'semua' };
    const idr = analyzeFlow({ ...common, currency: 'IDR' });
    const usd = analyzeFlow({ ...common, currency: 'USD' });
    const empty = analyzeFlow({ ...common, currency: 'IDR', month: '2026-09' });

    expect(idr.links.map((link) => link.kind)).toEqual(['expense']);
    expect(idr.metrics.expenseMinor).toBe(BigInt(rp(45_000)));
    expect(usd.links.map((link) => link.kind)).toEqual(['expense']);
    expect(usd.metrics.expenseMinor).toBe(1250n);
    expect(usd.nodes.some((node) => node.label === 'Rekening USD Contoh')).toBe(true);
    expect(idr.nodes.some((node) => node.label === 'Rekening USD Contoh')).toBe(false);
    expect(empty.hasFlows).toBe(false);
    expect(empty.links).toEqual([]);
    expect(empty.nodes).toEqual([]);
  });

  it('menampilkan jalur pelunasan pokok kartu dan Dana belum terlacak sebagai tujuan khusus', () => {
    const reports = [
      report('kartu', 'kartu-desember', [
        statement([row('2026-12-20', -rp(500_000), 'KOPI KEDAI CONTOH', 'purchase')], {
          provider: 'Bank Kartu',
          variant: 'tagihan-bulanan',
          account: 'Kartu Contoh',
          billing: { statementDate: '2026-12-26', billingCycleDay: 26 },
          period: {
            months: ['2026-12'],
            raw: '26/11/2026 - 25/12/2026',
            startDate: '2026-11-26',
            endDate: '2026-12-25',
          },
        }),
      ]),
      report('bank', 'bank-desember', [
        statement([
          row('2026-12-25', -rp(500_000), 'PEMBAYARAN KARTU KREDIT', 'repayment'),
          row('2026-12-26', -rp(200_000), 'TARIK TUNAI ATM', 'other'),
        ]),
      ]),
    ];
    const { map } = analyze(reports);
    const kinds = map.links.map((link) => link.kind);
    expect(kinds).toContain('expense');
    expect(kinds).toContain('principal-repayment');
    expect(kinds).toContain('untracked');
    const principal = map.links.find((link) => link.kind === 'principal-repayment');
    expect(principal?.amountMinor).toBe(BigInt(rp(500_000)));
    expect(principal?.toNodeId).toBe('target:card-principal');
    expect(principal?.roleNote).toBe(
      'Credit card principal repayment. It reduces cash and debt, not Spending.',
    );
    expect(map.metrics.expenseMinor).toBe(BigInt(rp(500_000)));
    expect(map.nodes.find((node) => node.label === 'Kartu Contoh')?.kind).toBe('account');
    expect(map.nodes.find((node) => node.kind === 'untracked')?.label).toBe('Untracked funds');
  });

  it('menampilkan penarikan tunai eksplisit sebagai jalur Cash withdrawal, bukan Untracked funds', () => {
    const reports = [
      report('bank', 'bank-desember', [
        statement([row('2026-12-15', -rp(200_000), 'TARIK TUNAI ATM', 'other')]),
      ]),
    ];
    const events = analyzeEvents(reports, emptyRules()).events;
    const cash = events.find((event) => event.description === 'TARIK TUNAI ATM')!;
    const rules = withTransferDecision(
      emptyRules(),
      cash.id,
      'withdrawal',
      '2026-12-22T06:30:00.000Z',
    );
    const ownership = analyzeOwnership(events, rules);
    const map = analyzeFlow({
      events,
      rules,
      ownership,
      reports,
      month: '2026-12',
      currency: 'IDR',
      project: 'semua',
    });

    expect(map.links.map((link) => link.kind)).toEqual(['withdrawal']);
    const link = map.links[0]!;
    expect(link.kindLabel).toBe('Cash withdrawal');
    expect(link.amountMinor).toBe(BigInt(rp(200_000)));
    expect(link.toNodeId).toBe('target:withdrawal');
    expect(link.roleNote).toBe(
      'Cash withdrawn and held as cash on hand. It is not counted as Spending; you can change this marking if you later know how the cash was used.',
    );
    expect(map.nodes.find((node) => node.kind === 'withdrawal')?.label).toBe('Cash withdrawals');
    expect(map.nodes.some((node) => node.kind === 'untracked')).toBe(false);
    expect(map.metrics.expenseMinor).toBe(0n);
  });
});
