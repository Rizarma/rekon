import { IDBFactory } from 'fake-indexeddb';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { EstimatesSection, type ReportEntry } from '../src/App';
import {
  resolveCategory,
  saveCategoryCorrection,
  saveMerchantRule,
  saveProjectTag,
} from '../src/analysis/categories';
import { analyzeEvents, withDedupeDecision, type AnalysisReport } from '../src/analysis/events';
import { analyzeFlow } from '../src/analysis/flow';
import { analyzeMatching, applyMatchesToEvents } from '../src/analysis/matching';
import { analyzeMonthly } from '../src/analysis/monthly';
import { analyzeOwnership, withTransferDecision } from '../src/analysis/ownership';
import { readBatch } from '../src/import';
import type { Statement } from '../src/model';
import {
  createStore,
  createStoredReport,
  emptyRules,
  type LocalData,
  type RekonStore,
  type Rules,
  type StoredReport,
} from '../src/store';
import { buildFilterOptions, normalizeFilters, type FilterState } from '../src/ui/filters';
import { PetaView } from '../src/views/PetaView';
import { HomeView } from '../src/views/HomeView';
import { StoredRulesPanel } from '../src/views/StoredRulesPanel';
import { TransaksiView } from '../src/views/TransaksiView';
import {
  buildBcaFixture,
  buildGoPayFixture,
  buildGojekFixture,
  buildJeniusCardFixture,
  buildJeniusFixture,
  buildSeaBankFixture,
} from './support/six-source-fixtures.mjs';

function rp(amount: number): number {
  return Math.round(amount * 100);
}

const DEC_TS = '2026-12-22T09:00:00.000Z';

const FILE_NAMES = {
  bcaNov: 'bca-november-sintetis.pdf',
  bcaDec: 'bca-desember-sintetis.pdf',
  bcaOverlap: 'bca-desember-tumpang-tindih-sintetis.pdf',
  seaBank: 'seabank-desember-sintetis.pdf',
  jeniusOld: 'jenius-format-lama-desember-sintetis.pdf',
  jeniusNew: 'jenius-format-baru-desember-sintetis.pdf',
  cardOct: 'jenius-cc-oktober-sintetis.pdf',
  cardNov: 'jenius-cc-november-sintetis.pdf',
  cardDec: 'jenius-cc-desember-sintetis.pdf',
  gopay: 'gopay-desember-sintetis.pdf',
  gopayOverlap: 'gopay-desember-tumpang-tindih-sintetis.pdf',
  gopayMismatch: 'gopay-selisih-sintetis.pdf',
  gojek: 'gojek-desember-sintetis.pdf',
} as const;

interface SyntheticPdf {
  id: keyof typeof FILE_NAMES;
  name: string;
  bytes: Uint8Array;
}

function buildDataset(): SyntheticPdf[] {
  return [
    {
      id: 'bcaNov',
      name: FILE_NAMES.bcaNov,
      bytes: buildBcaFixture({
        periodLabel: 'NOVEMBER 2026',
        openingMinor: rp(2_000_000),
        rows: [
          { date: '2026-11-05', description: 'GAJI NOVEMBER SINTETIS', minor: rp(5_000_000) },
          { date: '2026-11-10', description: 'PEMBAYARAN KARTU KREDIT', minor: -rp(500_000) },
          { date: '2026-11-15', description: 'PEMBELIAN KOPI NOVEMBER', minor: -rp(30_000) },
        ],
      }),
    },
    {
      id: 'bcaDec',
      name: FILE_NAMES.bcaDec,
      bytes: buildBcaFixture({
        periodLabel: 'DESEMBER 2026',
        openingMinor: rp(6_470_000),
        rows: [
          { date: '2026-12-02', description: 'GAJI DESEMBER SINTETIS', minor: rp(5_000_000) },
          { date: '2026-12-03', description: 'BUNGA TABUNGAN BCA', minor: rp(15_000) },
          { date: '2026-12-04', description: 'TRANSFER KE REK-SEABANK-01', minor: -rp(300_000) },
          { date: '2026-12-04', description: 'ADMIN TRANSFER', minor: -rp(2_500) },
          { date: '2026-12-06', description: 'PEMBELIAN KOPI SINTETIS', minor: -rp(35_000) },
          { date: '2026-12-08', description: 'TARIK TUNAI ATM', minor: -rp(200_000) },
          { date: '2026-12-09', description: 'PEMBELIAN KOPI SINTETIS', minor: -rp(25_000) },
          { date: '2026-12-12', description: 'TRANSFER KE REK-CONTOH-99', minor: -rp(100_000) },
        ],
      }),
    },
    {
      id: 'bcaOverlap',
      name: FILE_NAMES.bcaOverlap,
      bytes: buildBcaFixture({
        periodLabel: 'DESEMBER 2026',
        openingMinor: rp(500_000),
        rows: [{ date: '2026-12-06', description: 'PEMBELIAN KOPI SINTETIS', minor: -rp(35_000) }],
      }),
    },
    {
      id: 'seaBank',
      name: FILE_NAMES.seaBank,
      bytes: buildSeaBankFixture({
        openingMinor: rp(1_000_000),
        rows: [
          { date: '2026-12-04', description: 'TERIMA TRANSFER BCA', minor: rp(300_000) },
          { date: '2026-12-05', description: 'BUNGA TABUNGAN', minor: rp(12_500) },
          { date: '2026-12-05', description: 'PAJAK BUNGA', minor: -rp(2_500) },
          { date: '2026-12-06', description: 'PEMBELIAN BUKU', minor: -rp(75_000) },
          { date: '2026-12-07', description: 'TRANSFER KE GOPAY', minor: -rp(250_000) },
          { date: '2026-12-07', description: 'ADMIN TRANSFER', minor: -rp(5_000) },
        ],
      }),
    },
    {
      id: 'jeniusOld',
      name: FILE_NAMES.jeniusOld,
      bytes: buildJeniusFixture({
        format: 'lama',
        periodLabel: '01/12/2026 - 31/12/2026',
        blocks: [
          {
            account: 'Rekening Lama',
            currency: 'IDR',
            openingMinor: rp(2_000_000),
            rows: [
              { date: '2026-12-02', description: 'PEMBELIAN KOPI LAMA', minor: -rp(40_000) },
              { date: '2026-12-03', description: 'GAJI LAMA SINTETIS', minor: rp(500_000) },
              {
                date: '2026-12-05',
                description: 'TERIMA TRANSFER REKENING BARU',
                minor: rp(120_000),
              },
            ],
          },
          {
            account: 'Dolar Lama',
            currency: 'USD',
            openingMinor: 10_000,
            rows: [
              {
                date: '2026-12-06',
                description: 'PEMBELIAN LUAR NEGERI LAMA',
                minor: -2_500,
              },
              {
                date: '2026-12-08',
                description: 'TERIMA TRANSFER DOLAR LAMA',
                minor: 3_000,
              },
            ],
          },
        ],
      }),
    },
    {
      id: 'jeniusNew',
      name: FILE_NAMES.jeniusNew,
      bytes: buildJeniusFixture({
        format: 'baru',
        periodLabel: '01/12/2026 - 31/12/2026',
        blocks: [
          {
            account: 'Rekening Baru',
            currency: 'IDR',
            openingMinor: rp(1_500_000),
            rows: [
              {
                date: '2026-12-05',
                description: 'TRANSFER KE REKENING LAMA',
                minor: -rp(120_000),
              },
              { date: '2026-12-07', description: 'PEMBELIAN KOPI BARU', minor: -rp(45_000) },
              { date: '2026-12-09', description: 'GAJI BARU SINTETIS', minor: rp(750_000) },
              {
                date: '2026-12-10',
                description: 'BUNGA TABUNGAN BARU',
                minor: rp(2_000),
              },
            ],
          },
          {
            account: 'Dolar Baru',
            currency: 'USD',
            openingMinor: 20_000,
            rows: [
              {
                date: '2026-12-06',
                description: 'PEMBELIAN LUAR NEGERI BARU',
                minor: -1_250,
              },
              {
                date: '2026-12-10',
                description: 'BIAYA ADMINISTRASI BARU',
                minor: -200,
              },
              {
                date: '2026-12-12',
                description: 'TERIMA TRANSFER DOLAR BARU',
                minor: 4_000,
              },
            ],
          },
        ],
      }),
    },
    {
      id: 'cardOct',
      name: FILE_NAMES.cardOct,
      bytes: buildJeniusCardFixture({
        titleMonth: 'OKTOBER 2026',
        statementDate: '26 Oktober 2026',
        dueDate: '11 November 2026',
        openingMinor: 0,
        closingMinor: rp(500_000),
        rows: [
          {
            date: '2026-10-20',
            description: 'BELANJA LINTAS BULAN KARTU',
            minor: -rp(500_000),
          },
        ],
      }),
    },
    {
      id: 'cardNov',
      name: FILE_NAMES.cardNov,
      bytes: buildJeniusCardFixture({
        titleMonth: 'NOVEMBER 2026',
        statementDate: '26 November 2026',
        dueDate: '11 Desember 2026',
        openingMinor: rp(500_000),
        closingMinor: 0,
        rows: [
          {
            date: '2026-11-10',
            description: 'PEMBAYARAN KARTU KREDIT',
            minor: rp(500_000),
          },
        ],
      }),
    },
    {
      id: 'cardDec',
      name: FILE_NAMES.cardDec,
      bytes: buildJeniusCardFixture({
        titleMonth: 'DESEMBER 2026',
        statementDate: '26 Desember 2026',
        dueDate: '11 Januari 2027',
        openingMinor: 0,
        closingMinor: rp(60_000),
        rows: [
          {
            date: '2026-12-15',
            description: 'BELANJA DESEMBER KARTU',
            minor: -rp(60_000),
          },
        ],
      }),
    },
    {
      id: 'gopay',
      name: FILE_NAMES.gopay,
      bytes: buildGoPayFixture({
        account: 'GoPay Saldo',
        openingMinor: rp(50_000),
        rows: [
          {
            date: '2026-12-02',
            time: '09:15',
            method: 'QRIS',
            description: 'PEMBAYARAN QRIS KEDAI SINTETIS',
            minor: -rp(32_000),
            id: 'GP-SHARED-0001',
          },
          {
            date: '2026-12-07',
            time: '08:00',
            method: 'GoPay Saldo',
            description: 'TOP UP DARI BANK SEABANK',
            minor: rp(250_000),
            id: 'GP-TOPUP-0001',
          },
          {
            date: '2026-12-12',
            time: '19:02',
            method: 'QRIS',
            description: 'PEMBAYARAN QRIS WARUNG SINTETIS',
            minor: -rp(78_500),
            id: 'GP-MATCH-0001',
          },
          {
            date: '2026-12-12',
            time: '12:02',
            method: 'GoPay Saldo',
            description: 'GOFOOD KEDAI SINTETIS',
            minor: -rp(45_000),
            id: 'GP-MATCH-0002',
          },
          {
            date: '2026-12-14',
            time: '11:00',
            method: 'GoPay Saldo',
            description: 'PEMBELIAN PULSA SINTETIS',
            minor: -rp(20_000),
            id: 'GP-OTHER-0001',
          },
        ],
      }),
    },
    {
      id: 'gopayOverlap',
      name: FILE_NAMES.gopayOverlap,
      bytes: buildGoPayFixture({
        account: 'GoPay Saldo',
        openingMinor: rp(132_000),
        rows: [
          {
            date: '2026-12-02',
            time: '09:15',
            method: 'QRIS',
            description: 'PEMBAYARAN QRIS KEDAI SINTETIS',
            minor: -rp(32_000),
            id: 'GP-SHARED-0001',
          },
        ],
      }),
    },
    {
      id: 'gopayMismatch',
      name: FILE_NAMES.gopayMismatch,
      bytes: buildGoPayFixture({
        account: 'Dompet Selisih',
        openingMinor: rp(100_000),
        closingOverrideMinor: -rp(100_000),
        rows: [
          {
            date: '2026-12-09',
            time: '09:00',
            method: 'QRIS',
            description: 'PEMBELIAN BESAR SELISIH',
            minor: -rp(999_000),
            id: 'GS-0001',
          },
          {
            date: '2026-12-10',
            time: '09:00',
            method: 'GoPay Saldo',
            description: 'GAJI SELISIH SINTETIS',
            minor: rp(777_000),
            id: 'GS-0002',
          },
        ],
      }),
    },
    {
      id: 'gojek',
      name: FILE_NAMES.gojek,
      bytes: buildGojekFixture({
        orders: [
          {
            date: '2026-12-12',
            time: '19:05',
            service: 'GoFood',
            method: 'GoPay',
            description: 'Warung Sintetis',
            totalMinor: rp(78_500),
            externalId: 'ORD-SINTETIS-001',
          },
          {
            date: '2026-12-12',
            time: '12:05',
            service: 'GoFood',
            method: 'GoPay',
            description: 'Kedai Sintetis',
            totalMinor: rp(45_000),
            externalId: 'ORD-SINTETIS-002',
          },
          {
            date: '2026-12-13',
            time: '10:00',
            service: 'GoSend',
            method: 'Tunai',
            description: 'Kirim Paket Sintetis',
            totalMinor: rp(21_000),
            externalId: 'ORD-SINTETIS-003',
          },
        ],
      }),
    },
  ];
}

function toFile(pdf: SyntheticPdf): File {
  const copy = new Uint8Array(pdf.bytes.byteLength);
  copy.set(pdf.bytes);
  return new File([copy.buffer], pdf.name, { type: 'application/pdf' });
}

function containsBinary(value: unknown): boolean {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Blob) {
    return true;
  }
  if (Array.isArray(value)) return value.some(containsBinary);
  if (value && typeof value === 'object') return Object.values(value).some(containsBinary);
  return false;
}

function rawDump(factory: IDBFactory): Promise<Record<string, unknown[]>> {
  return new Promise((resolve, reject) => {
    const open = factory.open('rekon');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const names = ['reports', 'rules', 'meta'];
      const tx = db.transaction(names, 'readonly');
      const out: Record<string, unknown[]> = {};
      tx.oncomplete = () => {
        db.close();
        resolve(out);
      };
      tx.onabort = () => reject(tx.error);
      for (const name of names) {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => {
          out[name] = request.result as unknown[];
        };
      }
    };
  });
}

interface ImportedFlow {
  factory: IDBFactory;
  store: RekonStore;
  results: Awaited<ReturnType<typeof readBatch>>;
  storedReports: StoredReport[];
}

async function importFiles(
  pdfs: SyntheticPdf[],
  factory = new IDBFactory(),
): Promise<ImportedFlow> {
  const store = createStore(factory);
  const results = await readBatch(pdfs.map(toFile));
  const storedReports: StoredReport[] = [];
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    if (!result) continue;
    const stored = createStoredReport(
      result,
      `2026-12-22T08:00:${String(index).padStart(2, '0')}.000Z`,
    );
    await store.saveReport(stored);
    storedReports.push(stored);
  }
  return { factory, store, results, storedReports };
}

function toAnalysisReports(data: LocalData): AnalysisReport[] {
  return data.reports.map((report) => ({
    key: report.id,
    id: report.id,
    result: report.result,
  }));
}

function reportEntries(data: LocalData): ReportEntry[] {
  return data.reports.map((report) => ({
    key: report.id,
    id: report.id,
    result: report.result,
    saveState: 'saved',
  }));
}

interface PipelineResult {
  eventsAnalysis: ReturnType<typeof analyzeEvents>;
  matchingAnalysis: ReturnType<typeof analyzeMatching>;
  canonicalEvents: ReturnType<typeof applyMatchesToEvents>;
  ownershipAnalysis: ReturnType<typeof analyzeOwnership>;
  summary: ReturnType<typeof analyzeMonthly>;
  usdSummary: ReturnType<typeof analyzeMonthly>;
  flow: ReturnType<typeof analyzeFlow>;
  usdFlow: ReturnType<typeof analyzeFlow>;
}

function runPipeline(
  reports: AnalysisReport[],
  rules: Rules,
  month = '2026-12',
  project = 'semua',
): PipelineResult {
  const eventsAnalysis = analyzeEvents(reports, rules);
  const matchingAnalysis = analyzeMatching(reports, rules, eventsAnalysis.events);
  const canonicalEvents = applyMatchesToEvents(eventsAnalysis.events, matchingAnalysis);
  const ownershipAnalysis = analyzeOwnership(canonicalEvents, rules);
  const baseInput = {
    events: canonicalEvents,
    rules,
    ownership: ownershipAnalysis,
    reports,
    month,
    project,
    duplicates: eventsAnalysis.candidates,
    matches: matchingAnalysis.candidates,
  };
  const summary = analyzeMonthly({ ...baseInput, currency: 'IDR' });
  const usdSummary = analyzeMonthly({ ...baseInput, currency: 'USD' });
  const flow = analyzeFlow({
    events: canonicalEvents,
    rules,
    ownership: ownershipAnalysis,
    reports,
    month,
    currency: 'IDR',
    project,
  });
  const usdFlow = analyzeFlow({
    events: canonicalEvents,
    rules,
    ownership: ownershipAnalysis,
    reports,
    month,
    currency: 'USD',
    project,
  });
  return {
    eventsAnalysis,
    matchingAnalysis,
    canonicalEvents,
    ownershipAnalysis,
    summary,
    usdSummary,
    flow,
    usdFlow,
  };
}

function buildRules(reports: AnalysisReport[]): Rules {
  let rules = emptyRules();
  const initial = runPipeline(reports, rules);
  const duplicate = initial.eventsAnalysis.candidates.find(
    (candidate) =>
      candidate.left.description === 'PEMBELIAN KOPI SINTETIS' &&
      candidate.right.description === 'PEMBELIAN KOPI SINTETIS',
  );
  expect(duplicate).toBeDefined();
  rules = withDedupeDecision(rules, duplicate!.id, 'merge', DEC_TS);

  const afterMerge = runPipeline(reports, rules);
  const pendingTransfer = afterMerge.ownershipAnalysis.candidates.find((candidate) =>
    candidate.event.description.includes('REK-CONTOH-99'),
  );
  expect(pendingTransfer).toBeDefined();
  rules = withTransferDecision(rules, pendingTransfer!.id, 'internal-once', DEC_TS);

  const events = runPipeline(reports, rules).canonicalEvents;
  const kopi35 = events.find(
    (event) =>
      event.description === 'PEMBELIAN KOPI SINTETIS' && event.amount.minor === -rp(35_000),
  );
  const kopi25 = events.find(
    (event) =>
      event.description === 'PEMBELIAN KOPI SINTETIS' && event.amount.minor === -rp(25_000),
  );
  const buku = events.find((event) => event.description === 'PEMBELIAN BUKU');
  expect(kopi35).toBeDefined();
  expect(kopi25).toBeDefined();
  expect(buku).toBeDefined();
  rules = saveCategoryCorrection(rules, kopi25!.id, 'lainnya');
  rules = saveCategoryCorrection(rules, buku!.id, 'belanja-harian');
  rules = saveMerchantRule(rules, kopi35!, 'hiburan', DEC_TS);
  rules = saveProjectTag(rules, kopi25!.id, 'Proyek Sintetis A');
  return rules;
}

function bigintSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(bigintSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        bigintSafe(item),
      ]),
    );
  }
  return value;
}

function digestPipeline(result: PipelineResult): unknown {
  return {
    matched: result.matchingAnalysis.matchedPairs
      .map((pair) => [
        pair.gopay.description,
        pair.gojek.externalIds[0] ?? '',
        pair.gopay.amount.minor,
      ])
      .sort(),
    estimates: result.matchingAnalysis.estimates
      .map((estimate) => [
        estimate.event.externalIds[0] ?? '',
        estimate.event.amount.minor,
        estimate.separated,
      ])
      .sort(),
    pairs: result.ownershipAnalysis.pairs.map((pair) => [pair.debitId, pair.creditId]).sort(),
    resolvedTransfers: result.ownershipAnalysis.resolved
      .map((item) => [item.key, item.decision])
      .sort(),
    summary: bigintSafe({
      expense: result.summary.expense,
      income: result.summary.income,
      cashFlow: result.summary.cashFlow,
      interestFee: result.summary.interestFee,
      untracked: result.summary.untracked,
      reasons: result.summary.provisionalReasons.map((reason) => reason.kind).sort(),
    }),
    usdSummary: bigintSafe({
      expense: result.usdSummary.expense,
      income: result.usdSummary.income,
      cashFlow: result.usdSummary.cashFlow,
      interestFee: result.usdSummary.interestFee,
      untracked: result.usdSummary.untracked,
      reasons: result.usdSummary.provisionalReasons.map((reason) => reason.kind).sort(),
    }),
    flow: {
      metrics: bigintSafe(result.flow.metrics),
      nodes: result.flow.nodes
        .map((node) => [
          node.kind,
          node.label,
          node.column,
          node.amountMinor.toString(),
          node.order,
        ])
        .sort(),
      links: result.flow.links
        .map((link) => [
          link.kind,
          link.fromNodeId,
          link.toNodeId,
          link.amountMinor.toString(),
          link.transactionCount,
          link.mixedFunding,
        ])
        .sort(),
    },
    usdFlow: {
      metrics: bigintSafe(result.usdFlow.metrics),
      nodes: result.usdFlow.nodes
        .map((node) => [
          node.kind,
          node.label,
          node.column,
          node.amountMinor.toString(),
          node.order,
        ])
        .sort(),
      links: result.usdFlow.links
        .map((link) => [
          link.kind,
          link.fromNodeId,
          link.toNodeId,
          link.amountMinor.toString(),
          link.transactionCount,
          link.mixedFunding,
        ])
        .sort(),
    },
  };
}

describe('Verifikasi alur gabungan enam sumber sintetis (#15)', () => {
  it('mengimpor enam sumber, memvalidasi, dan menghitung nilai per rekening dan mata uang', async () => {
    const pdfs = buildDataset();
    const imported = await importFiles(pdfs);
    const byName = new Map(imported.results.map((result) => [result.fileName, result]));

    expect(imported.results).toHaveLength(13);
    for (const pdf of pdfs) {
      const result = byName.get(pdf.name);
      expect(result, pdf.name).toBeDefined();
      expect(result?.statements.length).toBeGreaterThan(0);
    }

    // Keenam sumber dan kedua varian rekening Jenius dikenali dari isi PDF.
    const variants = new Set<string>();
    for (const result of imported.results) {
      for (const statement of result.statements) {
        if (statement.kind === 'estimate') {
          variants.add(`${statement.provider}:${statement.variant}:estimate`);
        } else {
          variants.add(`${statement.provider}:${statement.variant}`);
        }
      }
    }
    expect(variants.has('BCA:rekening-tahapan')).toBe(true);
    expect(variants.has('SeaBank:rekening-koran')).toBe(true);
    expect(variants.has('Jenius:format-lama')).toBe(true);
    expect(variants.has('Jenius:format-baru')).toBe(true);
    expect(variants.has('Jenius:tagihan-bulanan')).toBe(true);
    expect(variants.has('GoPay:dompet-digital')).toBe(true);
    expect(variants.has('Gojek:riwayat-pesanan:estimate')).toBe(true);

    const mismatchResult = byName.get(FILE_NAMES.gopayMismatch);
    expect(mismatchResult?.warnings.some((warning) => warning.code === 'balance-mismatch')).toBe(
      true,
    );
    for (const pdf of pdfs) {
      if (pdf.id === 'gopayMismatch') continue;
      const result = byName.get(pdf.name);
      const mismatch = result?.warnings.some((warning) =>
        ['balance-mismatch', 'total-mismatch', 'count-mismatch'].includes(warning.code),
      );
      expect(mismatch, pdf.name).toBe(false);
    }

    const data = await imported.store.load();
    const reports = toAnalysisReports(data);
    const rules = buildRules(reports);
    const result = runPipeline(reports, rules);

    // Deduplikasi: KOPI tumpang tindih menjadi satu kejadian dengan dua bukti.
    const kopi35 = result.canonicalEvents.find(
      (event) =>
        event.description === 'PEMBELIAN KOPI SINTETIS' && event.amount.minor === -rp(35_000),
    );
    expect(kopi35?.evidence.map((evidence) => evidence.fileName).sort()).toEqual(
      [FILE_NAMES.bcaDec, FILE_NAMES.bcaOverlap].sort(),
    );
    const gopayShared = result.canonicalEvents.find((event) =>
      event.externalIds.includes('GP-SHARED-0001'),
    );
    expect(gopayShared?.evidence.map((evidence) => evidence.fileName).sort()).toEqual(
      [FILE_NAMES.gopay, FILE_NAMES.gopayOverlap].sort(),
    );
    expect(result.eventsAnalysis.candidates).toEqual([]);

    // Transfer internal berbiaya admin dan keputusan Tandai sekali.
    expect(result.ownershipAnalysis.pairs).toHaveLength(3);
    expect(result.ownershipAnalysis.untracked.map((event) => event.description)).toEqual([
      'TARIK TUNAI ATM',
    ]);
    expect(result.ownershipAnalysis.candidates).toEqual([]);
    const kopi25 = result.canonicalEvents.find(
      (event) =>
        event.description === 'PEMBELIAN KOPI SINTETIS' && event.amount.minor === -rp(25_000),
    );
    const buku = result.canonicalEvents.find((event) => event.description === 'PEMBELIAN BUKU');
    expect(resolveCategory(kopi25!, rules)).toMatchObject({
      categoryId: 'lainnya',
      sourceLabel: 'Koreksi transaksi',
    });
    expect(resolveCategory(kopi35!, rules)).toMatchObject({
      categoryId: 'hiburan',
      sourceLabel: 'Aturan merchant',
    });
    expect(resolveCategory(buku!, rules)).toMatchObject({
      categoryId: 'belanja-harian',
      sourceLabel: 'Koreksi transaksi',
    });
    expect(rules.projectTags?.[kopi25!.id]).toBe('Proyek Sintetis A');

    // GoPay-Gojek: dua pasangan cocok (nominal GoPay + rincian Gojek), satu perkiraan terpisah.
    expect(result.matchingAnalysis.matchedPairs).toHaveLength(2);
    expect(result.matchingAnalysis.estimates).toHaveLength(1);
    expect(result.matchingAnalysis.estimates[0]).toMatchObject({
      separated: false,
      event: { amount: { minor: -rp(21_000) }, externalIds: ['ORD-SINTETIS-003'] },
    });
    const matchedWarung = result.canonicalEvents.find((event) =>
      event.externalIds.includes('ORD-SINTETIS-001'),
    );
    expect(matchedWarung?.matchedOrder).toMatchObject({
      service: 'GoFood',
      merchant: 'Warung Sintetis',
      externalId: 'ORD-SINTETIS-001',
    });
    expect(matchedWarung?.amount.minor).toBe(-rp(78_500));
    expect(matchedWarung?.evidence.map((evidence) => evidence.fileName).sort()).toEqual(
      [FILE_NAMES.gopay, FILE_NAMES.gojek].sort(),
    );
    const matchedKedai = result.canonicalEvents.find((event) =>
      event.externalIds.includes('ORD-SINTETIS-002'),
    );
    expect(matchedKedai?.entryType).toBe('payment');
    expect(matchedKedai?.description).toContain('GoFood');

    // Ringkasan Desember IDR.
    const summary = result.summary;
    expect(summary.expense.totalMinor).toBe(BigInt(rp(465_500)));
    expect(summary.expense.transactionCount).toBe(13);
    expect(summary.expense.interestFeeIncludedMinor).toBe(BigInt(rp(10_000)));
    expect(
      Object.fromEntries(
        summary.expense.categories.map((category) => [category.categoryId, category.amountMinor]),
      ),
    ).toEqual({
      'makan-minum': BigInt(rp(208_500)),
      'belanja-harian': BigInt(rp(135_000)),
      lainnya: BigInt(rp(57_000)),
      hiburan: BigInt(rp(35_000)),
      'rumah-tagihan': BigInt(rp(20_000)),
    });
    expect(summary.expense.categoryTotalMinor).toBe(BigInt(rp(455_500)));
    expect(summary.income).toMatchObject({
      totalMinor: BigInt(rp(6_250_000)),
      transactionCount: 3,
    });
    expect(summary.interestFee.rows).toEqual([
      {
        kind: 'fees',
        label: 'Biaya',
        direction: 'out',
        amountMinor: BigInt(rp(7_500)),
      },
      {
        kind: 'interest-received',
        label: 'Bunga diterima',
        direction: 'in',
        amountMinor: BigInt(rp(29_500)),
      },
      {
        kind: 'tax',
        label: 'Pajak bunga',
        direction: 'out',
        amountMinor: BigInt(rp(2_500)),
      },
    ]);
    expect(summary.interestFee.outgoingMinor).toBe(BigInt(rp(10_000)));
    expect(summary.interestFee.incomingMinor).toBe(BigInt(rp(29_500)));
    expect(summary.cashFlow.combined).toEqual({
      inflowMinor: BigInt(rp(6_279_500)),
      outflowMinor: BigInt(rp(605_500)),
      netMinor: BigInt(rp(5_674_000)),
    });
    expect(summary.cashFlow.principalRepaymentMinor).toBe(0n);
    expect(summary.untracked).toMatchObject({
      totalMinor: BigInt(rp(200_000)),
      transactionCount: 1,
    });
    const accountsByIdr = Object.fromEntries(
      summary.cashFlow.accounts.map((account) => [
        account.label,
        {
          inflow: account.inflowMinor,
          outflow: account.outflowMinor,
          net: account.netMinor,
        },
      ]),
    );
    expect(accountsByIdr).toEqual({
      'BCA Tahapan': {
        inflow: BigInt(rp(5_015_000)),
        outflow: BigInt(rp(662_500)),
        net: BigInt(rp(4_352_500)),
      },
      Tabungan: {
        inflow: BigInt(rp(312_500)),
        outflow: BigInt(rp(332_500)),
        net: -BigInt(rp(20_000)),
      },
      'Rekening Lama': {
        inflow: BigInt(rp(620_000)),
        outflow: BigInt(rp(40_000)),
        net: BigInt(rp(580_000)),
      },
      'Rekening Baru': {
        inflow: BigInt(rp(752_000)),
        outflow: BigInt(rp(165_000)),
        net: BigInt(rp(587_000)),
      },
      'GoPay Saldo': {
        inflow: BigInt(rp(250_000)),
        outflow: BigInt(rp(175_500)),
        net: BigInt(rp(74_500)),
      },
    });
    expect(summary.cashFlow.accounts.some((account) => account.label === 'Dompet Selisih')).toBe(
      false,
    );
    expect(summary.provisionalReasons.map((reason) => reason.kind)).toEqual([
      'coverage-gap',
      'balance-mismatch',
      'billing-cutoff',
    ]);
    expect(
      summary.provisionalReasons.find((reason) => reason.kind === 'balance-mismatch')?.reportFiles,
    ).toEqual([FILE_NAMES.gopayMismatch]);
    const billingCutoff = summary.provisionalReasons.find(
      (reason) => reason.kind === 'billing-cutoff',
    );
    expect(billingCutoff?.message).toContain('26 Des 2026');
    expect(billingCutoff?.reportFiles).toEqual([FILE_NAMES.cardDec]);
    expect(summary.coverage.reportCount).toBe(10);

    // Ringkasan USD (dua rekening Jenius).
    expect(result.usdSummary.expense.totalMinor).toBe(3_950n);
    expect(result.usdSummary.expense.categories).toHaveLength(1);
    expect(result.usdSummary.expense.categories[0]).toMatchObject({
      categoryId: 'lainnya',
      amountMinor: 3_750n,
    });
    expect(result.usdSummary.income).toMatchObject({ totalMinor: 7_000n, transactionCount: 2 });
    expect(result.usdSummary.interestFee.rows).toEqual([
      {
        kind: 'fees',
        label: 'Biaya',
        direction: 'out',
        amountMinor: 200n,
      },
    ]);
    expect(result.usdSummary.cashFlow.combined).toEqual({
      inflowMinor: 7_000n,
      outflowMinor: 3_950n,
      netMinor: 3_050n,
    });
    expect(
      Object.fromEntries(
        result.usdSummary.cashFlow.accounts.map((account) => [
          account.label,
          [account.inflowMinor, account.outflowMinor, account.netMinor],
        ]),
      ),
    ).toEqual({
      'Dolar Lama': [3_000n, 2_500n, 500n],
      'Dolar Baru': [4_000n, 1_450n, 2_550n],
    });

    // Peta aliran dana Desember IDR: transfer internal tidak menggandakan Pengeluaran.
    expect(result.flow.metrics.expenseMinor).toBe(BigInt(rp(465_500)));
    expect(result.flow.metrics.internalTransferMinor).toBe(BigInt(rp(770_000)));
    expect(result.flow.metrics.mixedFundingAccountCount).toBeGreaterThan(0);
    expect(result.flow.nodes.some((node) => node.label === 'Dompet Selisih')).toBe(false);
    expect(
      result.flow.nodes
        .filter((node) => node.kind === 'account')
        .map((node) => node.label)
        .sort(),
    ).toEqual(
      [
        'BCA Tahapan',
        'GoPay Saldo',
        'Kartu Kredit',
        'REK-CONTOH-99',
        'Rekening Baru',
        'Rekening Lama',
        'Tabungan',
      ].sort(),
    );
    expect(
      Object.fromEntries(
        result.flow.nodes
          .filter(
            (node) =>
              node.kind === 'category' || node.kind === 'untracked' || node.kind === 'interest-fee',
          )
          .map((node) => [node.label, node.amountMinor]),
      ),
    ).toEqual({
      'Food & dining': BigInt(rp(208_500)),
      'Everyday shopping': BigInt(rp(135_000)),
      Other: BigInt(rp(57_000)),
      Entertainment: BigInt(rp(35_000)),
      'Home & bills': BigInt(rp(20_000)),
      'Untracked funds': BigInt(rp(200_000)),
      'Interest & fees': BigInt(rp(10_000)),
    });
    expect(result.flow.links.filter((link) => link.kind === 'internal-transfer')).toHaveLength(4);
    const matchedFlowLink = result.flow.links
      .filter((link) => link.kind === 'expense')
      .flatMap((link) => link.transactions)
      .find((tx) => tx.description.includes('Warung Sintetis'));
    expect(matchedFlowLink?.evidence.map((evidence) => evidence.fileName).sort()).toEqual(
      [FILE_NAMES.gopay, FILE_NAMES.gojek].sort(),
    );
    expect(result.usdFlow.metrics.expenseMinor).toBe(3_950n);
    expect(result.usdFlow.metrics.internalTransferMinor).toBe(0n);

    // Filter Penanda proyek konsisten di Ringkasan dan Peta.
    const filteredSummary = runPipeline(reports, rules, '2026-12', 'Proyek Sintetis A');
    expect(filteredSummary.summary.expense.totalMinor).toBe(BigInt(rp(25_000)));
    expect(filteredSummary.summary.income.totalMinor).toBe(BigInt(rp(6_250_000)));
    expect(filteredSummary.summary.cashFlow.combined).toEqual(summary.cashFlow.combined);
    expect(filteredSummary.flow.metrics.expenseMinor).toBe(BigInt(rp(25_000)));
  });

  it('menghitung skenario kartu kredit lintas bulan: Oktober belanja, November pelunasan pokok', async () => {
    const imported = await importFiles(buildDataset());
    const data = await imported.store.load();
    const reports = toAnalysisReports(data);
    const rules = buildRules(reports);

    const october = runPipeline(reports, rules, '2026-10');
    expect(october.summary.expense.totalMinor).toBe(BigInt(rp(500_000)));
    expect(october.summary.expense.categories).toEqual([
      expect.objectContaining({
        categoryId: 'belanja-harian',
        amountMinor: BigInt(rp(500_000)),
      }),
    ]);
    expect(october.summary.income.totalMinor).toBe(0n);
    expect(october.summary.cashFlow.combined.outflowMinor).toBe(0n);
    expect(october.summary.cashFlow.principalRepaymentMinor).toBe(0n);
    expect(october.flow.metrics.expenseMinor).toBe(BigInt(rp(500_000)));
    expect(october.flow.links.some((link) => link.kind === 'principal-repayment')).toBe(false);

    const november = runPipeline(reports, rules, '2026-11');
    expect(november.summary.expense.totalMinor).toBe(BigInt(rp(30_000)));
    expect(november.summary.income.totalMinor).toBe(BigInt(rp(5_000_000)));
    expect(november.summary.cashFlow.principalRepaymentMinor).toBe(BigInt(rp(500_000)));
    expect(november.summary.cashFlow.combined).toEqual({
      inflowMinor: BigInt(rp(5_000_000)),
      outflowMinor: BigInt(rp(530_000)),
      netMinor: BigInt(rp(4_470_000)),
    });
    expect(
      november.summary.cashFlow.accounts.find((account) => account.label === 'Kartu Kredit'),
    ).toMatchObject({
      inflowMinor: BigInt(rp(500_000)),
      outflowMinor: 0n,
      netMinor: BigInt(rp(500_000)),
    });
    // Statement kartu November hanya memuat pelunasan, tetapi rincian Oktober tersedia.
    expect(
      november.summary.provisionalReasons.some(
        (reason) => reason.kind === 'repayment-without-details',
      ),
    ).toBe(false);
    const novemberPrincipal = november.flow.links.find(
      (link) => link.kind === 'principal-repayment',
    );
    expect(novemberPrincipal).toMatchObject({
      amountMinor: BigInt(rp(500_000)),
      transactionCount: 1,
    });
    expect(novemberPrincipal?.transactions[0]?.evidenceIncoming?.[0]?.fileName).toBe(
      FILE_NAMES.cardNov,
    );
    expect(november.flow.metrics.expenseMinor).toBe(BigInt(rp(30_000)));
  });

  it('memperbarui billing-cutoff tagihan kartu tanpa period.endDate saat tagihan lanjutan datang', async () => {
    const imported = await importFiles(buildDataset());
    const data = await imported.store.load();
    const reports = toAnalysisReports(data);
    const rules = buildRules(reports);
    const before = runPipeline(reports, rules);

    const cardDecReport = reports.find((report) => report.result.fileName === FILE_NAMES.cardDec);
    expect(cardDecReport?.result.statements[0]?.billing?.statementDate).toBe('2026-12-26');
    expect(cardDecReport?.result.statements[0]?.period?.endDate).toBeUndefined();

    const cutoff = before.summary.provisionalReasons.find(
      (reason) => reason.kind === 'billing-cutoff',
    );
    expect(cutoff?.message).toContain('26 Des 2026');
    expect(cutoff?.reportFiles).toEqual([FILE_NAMES.cardDec]);
    expect(before.summary.provisionalReasons.some((reason) => reason.kind === 'coverage-gap')).toBe(
      true,
    );

    const closureStatement: Statement = {
      provider: 'Jenius',
      variant: 'tagihan-bulanan',
      currency: 'IDR',
      account: 'Kartu Kredit',
      cardLast4: '8842',
      billing: { statementDate: '2027-01-26', billingCycleDay: 26 },
      period: {
        months: ['2026-12', '2027-01'],
        raw: '27/12/2026 - 25/01/2027',
        startDate: '2026-12-27',
        endDate: '2027-01-25',
      },
      rows: [],
      warnings: [],
    };
    const closureReport: AnalysisReport = {
      key: 'kartu-januari-sintetis',
      id: 'kartu-januari-sintetis',
      result: {
        fileName: 'jenius-cc-januari-sintetis.pdf',
        status: 'ok',
        statements: [closureStatement],
        warnings: [],
        pageCount: 2,
        fingerprint: 'a'.repeat(64),
        pageFingerprints: ['b'.repeat(64)],
      },
    };
    const after = runPipeline([...reports, closureReport], rules);
    expect(
      after.summary.provisionalReasons.some((reason) => reason.kind === 'billing-cutoff'),
    ).toBe(false);
    expect(after.summary.provisionalReasons.some((reason) => reason.kind === 'coverage-gap')).toBe(
      false,
    );
  });

  it('menghasilkan hasil akhir identik untuk urutan impor berbeda (IDR dan USD)', async () => {
    const pdfs = buildDataset();
    const shuffled = [
      pdfs[9]!,
      pdfs[0]!,
      pdfs[10]!,
      pdfs[3]!,
      pdfs[8]!,
      pdfs[1]!,
      pdfs[11]!,
      pdfs[4]!,
      pdfs[12]!,
      pdfs[2]!,
      pdfs[7]!,
      pdfs[5]!,
      pdfs[6]!,
    ];
    const orders = [pdfs, [...pdfs].reverse(), shuffled];
    const digests: unknown[] = [];
    const rulesList: Rules[] = [];

    for (const order of orders) {
      const imported = await importFiles(order);
      const initialData = await imported.store.load();
      const reports = toAnalysisReports(initialData);
      const rules = buildRules(reports);
      await imported.store.saveRules(rules);
      const reloaded = await createStore(imported.factory).load();
      expect(reloaded.reports.map((report) => report.id).sort()).toEqual(
        initialData.reports.map((report) => report.id).sort(),
      );
      const result = runPipeline(toAnalysisReports(reloaded), reloaded.rules);
      digests.push(digestPipeline(result));
      rulesList.push(reloaded.rules);
    }

    expect(digests[1]).toEqual(digests[0]);
    expect(digests[2]).toEqual(digests[0]);
    expect(rulesList[1]).toEqual(rulesList[0]);
    expect(rulesList[2]).toEqual(rulesList[0]);
  });

  it('menyimpan laporan dan aturan ke IndexedDB tanpa byte PDF lalu memuat ulang sama', async () => {
    const imported = await importFiles(buildDataset());
    const initialData = await imported.store.load();
    const reports = toAnalysisReports(initialData);
    const rules = buildRules(reports);
    await imported.store.saveRules(rules);
    const before = digestPipeline(runPipeline(reports, rules));

    const raw = await rawDump(imported.factory);
    expect(raw.reports).toHaveLength(13);
    expect(raw.rules).toHaveLength(1);
    expect(containsBinary(raw)).toBe(false);
    expect(JSON.stringify(raw)).not.toContain('%PDF');
    expect(JSON.stringify(raw)).not.toContain('PDF-1.');

    const reloadedStore = createStore(imported.factory);
    const reloaded = await reloadedStore.load();
    expect(reloaded.rules).toEqual(rules);
    expect(containsBinary(reloaded)).toBe(false);
    expect(reloaded.reports).toHaveLength(13);
    const after = digestPipeline(runPipeline(toAnalysisReports(reloaded), reloaded.rules));
    expect(after).toEqual(before);
  });

  it('menghapus sumber tumpang tindih mempertahankan kejadian dan menghitung ulang ringkasan serta peta', async () => {
    // Kasus 1: hapus laporan GoPay tumpang tindih -> kejadian bersama tetap ada lewat bukti lain.
    const first = await importFiles(buildDataset());
    const initialData = await first.store.load();
    const initialReports = toAnalysisReports(initialData);
    const rules = buildRules(initialReports);
    await first.store.saveRules(rules);
    const before = runPipeline(initialReports, rules);
    expect(before.summary.expense.totalMinor).toBe(BigInt(rp(465_500)));

    const overlapReport = initialData.reports.find(
      (report) => report.result.fileName === FILE_NAMES.gopayOverlap,
    );
    expect(overlapReport).toBeDefined();
    await first.store.remove(overlapReport!.id);
    const afterOverlapDelete = await createStore(first.factory).load();
    const reportsAfterOverlap = toAnalysisReports(afterOverlapDelete);
    const resultAfterOverlap = runPipeline(reportsAfterOverlap, afterOverlapDelete.rules);
    expect(digestPipeline(resultAfterOverlap)).toEqual(digestPipeline(before));
    const sharedAfter = resultAfterOverlap.canonicalEvents.find((event) =>
      event.externalIds.includes('GP-SHARED-0001'),
    );
    expect(sharedAfter?.evidence.map((evidence) => evidence.fileName)).toEqual([FILE_NAMES.gopay]);

    // Kasus 2: hapus laporan BCA Desember utama -> KOPI tumpang tindih tetap ada dari laporan overlap.
    const second = await importFiles(buildDataset());
    const secondData = await second.store.load();
    const secondReports = toAnalysisReports(secondData);
    const secondRules = buildRules(secondReports);
    await second.store.saveRules(secondRules);
    const bcaMain = secondData.reports.find(
      (report) => report.result.fileName === FILE_NAMES.bcaDec,
    );
    expect(bcaMain).toBeDefined();
    await second.store.remove(bcaMain!.id);
    const afterDelete = await createStore(second.factory).load();
    const reportsAfterDelete = toAnalysisReports(afterDelete);
    const resultAfterDelete = runPipeline(reportsAfterDelete, afterDelete.rules);

    const kopiAfter = resultAfterDelete.canonicalEvents.find(
      (event) =>
        event.description === 'PEMBELIAN KOPI SINTETIS' && event.amount.minor === -rp(35_000),
    );
    expect(kopiAfter).toBeDefined();
    expect(kopiAfter?.evidence.map((evidence) => evidence.fileName)).toEqual([
      FILE_NAMES.bcaOverlap,
    ]);
    // Aturan merchant (berdasarkan nama merchant) tetap berlaku; koreksi khusus pada transaksi
    // yang sumbernya terhapus tidak lagi dihitung, dan total dihitung ulang dari bukti tersisa.
    expect(resolveCategory(kopiAfter!, afterDelete.rules)).toMatchObject({
      categoryId: 'hiburan',
      sourceLabel: 'Aturan merchant',
    });
    expect(resultAfterDelete.summary.expense.totalMinor).toBe(BigInt(rp(438_000)));
    expect(
      Object.fromEntries(
        resultAfterDelete.summary.expense.categories.map((category) => [
          category.categoryId,
          category.amountMinor,
        ]),
      ),
    ).toEqual({
      'makan-minum': BigInt(rp(208_500)),
      'belanja-harian': BigInt(rp(135_000)),
      lainnya: BigInt(rp(32_000)),
      hiburan: BigInt(rp(35_000)),
      'rumah-tagihan': BigInt(rp(20_000)),
    });
    expect(resultAfterDelete.summary.income.totalMinor).toBe(BigInt(rp(1_550_000)));
    expect(resultAfterDelete.summary.cashFlow.combined).toEqual({
      inflowMinor: BigInt(rp(1_564_500)),
      // Belanja kartu Rp60.000 tidak menggerakkan kas sampai pelunasan; sisanya kas keluar.
      outflowMinor: BigInt(rp(378_000)),
      netMinor: BigInt(rp(1_186_500)),
    });
    expect(resultAfterDelete.summary.untracked.totalMinor).toBe(0n);
    expect(resultAfterDelete.flow.metrics).toEqual({
      expenseMinor: BigInt(rp(438_000)),
      internalTransferMinor: BigInt(rp(370_000)),
      mixedFundingAccountCount: 4,
    });
    expect(
      resultAfterDelete.flow.links
        .filter((link) => link.kind === 'expense')
        .flatMap((link) => link.transactions)
        .filter((tx) => tx.description === 'PEMBELIAN KOPI SINTETIS')
        .map((tx) => tx.evidence.map((evidence) => evidence.fileName)),
    ).toEqual([[FILE_NAMES.bcaOverlap]]);
    expect(resultAfterDelete.flow.links.some((link) => link.kind === 'untracked')).toBe(false);
    expect(resultAfterDelete.matchingAnalysis.matchedPairs).toHaveLength(2);
  });

  it('menghapus GoPay utama menghitung ulang estimasi Gojek, Ringkasan, dan Peta dari sisi tersisa', async () => {
    const imported = await importFiles(buildDataset());
    const data = await imported.store.load();
    const reports = toAnalysisReports(data);
    const rules = buildRules(reports);
    await imported.store.saveRules(rules);
    const gopayReport = data.reports.find((report) => report.result.fileName === FILE_NAMES.gopay);
    expect(gopayReport).toBeDefined();
    await imported.store.remove(gopayReport!.id);
    const after = await createStore(imported.factory).load();
    expect(after.reports).toHaveLength(12);
    expect(after.reports.some((report) => report.result.fileName === FILE_NAMES.gopay)).toBe(false);
    const result = runPipeline(toAnalysisReports(after), after.rules);

    // Sisi GoPay yang tersisa hanya laporan tumpang tindih; semua pesanan Gojek jadi perkiraan.
    const sharedAfter = result.canonicalEvents.find((event) =>
      event.externalIds.includes('GP-SHARED-0001'),
    );
    expect(sharedAfter?.evidence.map((evidence) => evidence.fileName)).toEqual([
      FILE_NAMES.gopayOverlap,
    ]);
    expect(result.matchingAnalysis.matchedPairs).toHaveLength(0);
    expect(
      result.matchingAnalysis.estimates.map((estimate) => [
        estimate.event.externalIds[0],
        estimate.event.amount.minor,
        estimate.separated,
      ]),
    ).toEqual([
      ['ORD-SINTETIS-001', -rp(78_500), false],
      ['ORD-SINTETIS-002', -rp(45_000), false],
      ['ORD-SINTETIS-003', -rp(21_000), false],
    ]);
    expect(result.canonicalEvents.some((event) => event.matchedOrder !== undefined)).toBe(false);
    expect(result.ownershipAnalysis.pairs).toHaveLength(2);
    expect(
      result.ownershipAnalysis.candidates.map((candidate) => candidate.event.description),
    ).toEqual(['TRANSFER KE GOPAY']);

    // Ringkasan dan Peta dihitung ulang tanpa belanja GoPay yang sumbernya terhapus.
    expect(result.summary.expense.totalMinor).toBe(BigInt(rp(322_000)));
    expect(result.summary.expense.transactionCount).toBe(10);
    expect(
      Object.fromEntries(
        result.summary.expense.categories.map((category) => [
          category.categoryId,
          category.amountMinor,
        ]),
      ),
    ).toEqual({
      'belanja-harian': BigInt(rp(135_000)),
      'makan-minum': BigInt(rp(85_000)),
      lainnya: BigInt(rp(57_000)),
      hiburan: BigInt(rp(35_000)),
    });
    expect(result.summary.income.totalMinor).toBe(BigInt(rp(6_250_000)));
    expect(result.summary.cashFlow.combined).toEqual({
      inflowMinor: BigInt(rp(6_279_500)),
      outflowMinor: BigInt(rp(712_000)),
      netMinor: BigInt(rp(5_567_500)),
    });
    expect(result.summary.provisionalReasons.map((reason) => reason.kind)).toEqual([
      'coverage-gap',
      'balance-mismatch',
      'billing-cutoff',
      'pending-transfers',
    ]);
    expect(result.flow.metrics).toEqual({
      expenseMinor: BigInt(rp(322_000)),
      internalTransferMinor: BigInt(rp(520_000)),
      mixedFundingAccountCount: 4,
    });
    expect(
      Object.fromEntries(
        result.flow.nodes
          .filter(
            (node) =>
              node.kind === 'category' || node.kind === 'untracked' || node.kind === 'interest-fee',
          )
          .map((node) => [node.label, node.amountMinor]),
      ),
    ).toEqual({
      'Everyday shopping': BigInt(rp(135_000)),
      'Food & dining': BigInt(rp(85_000)),
      Other: BigInt(rp(57_000)),
      Entertainment: BigInt(rp(35_000)),
      'Untracked funds': BigInt(rp(200_000)),
      'Interest & fees': BigInt(rp(10_000)),
    });
    expect(
      result.flow.links.some(
        (link) => link.kind === 'needs-review' && link.amountMinor === BigInt(rp(250_000)),
      ),
    ).toBe(true);
    expect(
      result.flow.links
        .filter((link) => link.kind === 'expense')
        .flatMap((link) => link.transactions)
        .some((transaction) => transaction.description.includes('Warung Sintetis')),
    ).toBe(false);
  });

  it('menghapus Gojek mempertahankan belanja GoPay sebagai transaksi biasa tanpa perkiraan', async () => {
    const imported = await importFiles(buildDataset());
    const data = await imported.store.load();
    const reports = toAnalysisReports(data);
    const rules = buildRules(reports);
    await imported.store.saveRules(rules);
    const gojekReport = data.reports.find((report) => report.result.fileName === FILE_NAMES.gojek);
    expect(gojekReport).toBeDefined();
    await imported.store.remove(gojekReport!.id);
    const after = await createStore(imported.factory).load();
    expect(after.reports).toHaveLength(12);
    const result = runPipeline(toAnalysisReports(after), after.rules);

    expect(result.matchingAnalysis.matchedPairs).toHaveLength(0);
    expect(result.matchingAnalysis.estimates).toEqual([]);
    expect(result.ownershipAnalysis.candidates).toEqual([]);
    expect(result.ownershipAnalysis.pairs).toHaveLength(3);
    const warung = result.canonicalEvents.find(
      (event) =>
        event.description === 'PEMBAYARAN QRIS WARUNG SINTETIS' &&
        event.amount.minor === -rp(78_500),
    );
    expect(warung?.evidence.map((evidence) => evidence.fileName)).toEqual([FILE_NAMES.gopay]);
    expect(warung?.matchedOrder).toBeUndefined();

    expect(result.summary.expense.totalMinor).toBe(BigInt(rp(465_500)));
    expect(result.summary.expense.transactionCount).toBe(13);
    expect(result.summary.cashFlow.combined).toEqual({
      inflowMinor: BigInt(rp(6_279_500)),
      outflowMinor: BigInt(rp(605_500)),
      netMinor: BigInt(rp(5_674_000)),
    });
    expect(result.summary.provisionalReasons.map((reason) => reason.kind)).toEqual([
      'coverage-gap',
      'balance-mismatch',
      'billing-cutoff',
    ]);
    expect(result.flow.metrics).toEqual({
      expenseMinor: BigInt(rp(465_500)),
      internalTransferMinor: BigInt(rp(770_000)),
      mixedFundingAccountCount: 5,
    });
    expect(
      result.flow.nodes.find((node) => node.kind === 'category' && node.label === 'Food & dining')
        ?.amountMinor,
    ).toBe(BigInt(rp(208_500)));
    expect(result.flow.links.some((link) => link.kind === 'needs-review')).toBe(false);
  });

  it('satu sumber saja tetap berguna untuk ringkasan dan peta', async () => {
    const pdfs = buildDataset();
    const bcaDec = pdfs.find((pdf) => pdf.id === 'bcaDec')!;
    const imported = await importFiles([bcaDec]);
    const data = await imported.store.load();
    const reports = toAnalysisReports(data);
    const rules = emptyRules();
    const result = runPipeline(reports, rules);

    expect(result.summary.hasMonthCurrencyData).toBe(true);
    expect(result.summary.expense.totalMinor).toBe(BigInt(rp(62_500)));
    expect(result.summary.income.totalMinor).toBe(BigInt(rp(5_000_000)));
    expect(result.summary.interestFee.incomingMinor).toBe(BigInt(rp(15_000)));
    expect(result.summary.untracked.totalMinor).toBe(BigInt(rp(200_000)));
    // Dua transfer keluar belum ditandai tetap tampil sebagai Perlu ditinjau di Arus kas.
    expect(result.summary.coverage.pendingTransferCount).toBe(2);
    expect(result.summary.cashFlow.combined).toEqual({
      inflowMinor: BigInt(rp(5_015_000)),
      outflowMinor: BigInt(rp(662_500)),
      netMinor: BigInt(rp(4_352_500)),
    });
    expect(result.flow.metrics.expenseMinor).toBe(BigInt(rp(62_500)));
    expect(result.flow.links.length).toBeGreaterThan(0);

    const gojekPdf = pdfs.find((pdf) => pdf.id === 'gojek')!;
    const estimateImport = await importFiles([gojekPdf]);
    const estimateData = await estimateImport.store.load();
    const estimateReports = toAnalysisReports(estimateData);
    const estimateAnalysis = analyzeMatching(estimateReports, emptyRules());
    expect(estimateAnalysis.estimates).toHaveLength(3);
    const events = analyzeEvents(estimateReports, emptyRules()).events;
    expect(events).toEqual([]);
    const html = renderToStaticMarkup(
      <PetaView
        map={analyzeFlow({
          events,
          rules: emptyRules(),
          ownership: analyzeOwnership(events, emptyRules()),
          reports: estimateReports,
          month: '2026-12',
          currency: 'IDR',
          project: 'semua',
        })}
        filters={{ month: '2026-12', currency: 'IDR', project: 'semua' }}
        filterOptions={{ months: ['2026-12'], currencies: ['IDR'], projectTags: [] }}
        hasReports
        onlyEstimates
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(html).toContain('Gojek orders need payment evidence to appear on the Cashflow map.');
  });

  it('menampilkan hasil gabungan di Ringkasan, Peta, Transaksi, Perkiraan, dan Aturan tersimpan', async () => {
    const imported = await importFiles(buildDataset());
    const data = await imported.store.load();
    const reports = toAnalysisReports(data);
    const rules = buildRules(reports);
    const result = runPipeline(reports, rules);
    const options = buildFilterOptions(result.canonicalEvents, rules, result.ownershipAnalysis);
    const filters: FilterState = normalizeFilters(
      { month: '2026-12', currency: 'IDR', project: 'semua' },
      options,
    );
    expect(options.months).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(options.currencies).toEqual(['IDR', 'USD']);
    expect(options.projectTags).toEqual(['Proyek Sintetis A']);

    const ringkasan = renderToStaticMarkup(
      <HomeView
        hasReports
        summary={result.summary}
        filters={filters}
        filterOptions={options}
        storageStatus="ready"
        internalTransferMinor={result.flow.metrics.internalTransferMinor}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(ringkasan).toContain('Monthly overview');
    expect(ringkasan).toContain('Rp465,500.00');
    expect(ringkasan).toMatch(/Cash in<\/dt><dd[^>]*>Rp6,279,500\.00<\/dd>/);
    expect(ringkasan).toMatch(/Cash out<\/dt><dd[^>]*>Rp605,500\.00<\/dd>/);
    expect(ringkasan).not.toContain('Based on 10 verified reports');
    expect(ringkasan).not.toContain('hp-foot');
    expect(ringkasan).toContain('Provisional totals');
    expect(ringkasan).toContain('View source reports');
    expect(ringkasan).toContain(FILE_NAMES.gopayMismatch);

    const peta = renderToStaticMarkup(
      <PetaView
        map={result.flow}
        filters={filters}
        filterOptions={options}
        hasReports
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
      />,
    );
    expect(peta).toContain('Spending Rp465.500,00');
    expect(peta).toContain('Internal transfers Rp770.000,00 (not included in Spending)');
    for (const label of [
      'BCA Tahapan',
      'Tabungan',
      'Rekening Lama',
      'Rekening Baru',
      'GoPay Saldo',
      'Kartu Kredit',
      'Untracked funds',
    ]) {
      expect(peta).toContain(label);
    }
    expect(peta).not.toContain('Dompet Selisih');

    const transaksi = renderToStaticMarkup(
      <TransaksiView
        events={result.canonicalEvents}
        rules={rules}
        ownershipAnalysis={result.ownershipAnalysis}
        filters={filters}
        filterOptions={options}
        onFiltersChange={() => undefined}
        onClearProjectFilter={() => undefined}
        onSaveCategoryCorrection={async () => true}
        onRemoveCategoryCorrection={async () => true}
        onSaveMerchantRule={async () => true}
        onSaveProjectTag={async () => true}
      />,
    );
    expect(transaksi).toContain('Category source: Transaction correction');
    expect(transaksi).toContain('Category source: Merchant rule');
    expect(transaksi).toContain('Proyek Sintetis A');
    expect(transaksi).toContain('GoFood · Warung Sintetis');
    expect(transaksi).toContain('Matches Gojek order');
    expect(transaksi).not.toContain('evidence-toggle');
    expect(transaksi).not.toContain('2 evidence');

    const estimates = renderToStaticMarkup(
      <EstimatesSection
        entries={reportEntries(data).filter((entry) => entry.result.fileName === FILE_NAMES.gojek)}
        matchingAnalysis={result.matchingAnalysis}
      />,
    );
    expect(estimates).toContain('1 of 3 orders are still estimates');
    expect(estimates).toContain('ORD-SINTETIS-003');
    expect(estimates).not.toContain('ORD-SINTETIS-001');
    expect(estimates).not.toContain('ORD-SINTETIS-002');

    const panel = renderToStaticMarkup(
      <StoredRulesPanel
        rules={rules}
        ownershipAnalysis={result.ownershipAnalysis}
        canonicalEvents={result.canonicalEvents}
      />,
    );
    expect(panel).toContain('Merchant rules (1)');
    expect(panel).toContain('PEMBELIAN KOPI SINTETIS → Entertainment');
    expect(panel).toContain('2 transaction corrections · 1 tagged transaction');
  });
});
