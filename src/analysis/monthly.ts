import { BUILT_IN_CATEGORIES, categoryName, resolveCategory } from './categories';
import type { AnalysisReport, CanonicalEvent } from './events';
import type { OwnershipAnalysis } from './ownership';
import {
  EXPENSE_ANALYSIS_ROLES,
  absMinor,
  cardRepaymentEventIds,
  daysInMonth,
  disambiguateAccountLabels,
  eventIsCard,
  eventIsWallet,
  fallbackAccountLabel,
  isEventMismatched,
  isStatementMismatched,
  matchCardRepaymentLegs,
  mismatchedReportKeys,
  monthEnd,
  previousMonth,
  projectMatches,
  resolveAnalysisRole,
  statementAccountKey,
  statementCoveredDays,
  statementCoversMonth,
  statementIsCard,
  type AnalysisRole,
} from './shared';
import type { Statement } from '../model';
import type { Rules } from '../store';

type MonthlyProvisionalKind =
  | 'coverage-gap'
  | 'balance-mismatch'
  | 'billing-cutoff'
  | 'repayment-without-details'
  | 'pending-duplicates'
  | 'pending-matches'
  | 'pending-transfers';

type MonthlyReasonAction = 'tambah-laporan' | 'lihat-laporan' | 'buka-tinjauan';

interface MonthlyProvisionalReason {
  kind: MonthlyProvisionalKind;
  message: string;
  action?: MonthlyReasonAction;
  reportKeys?: string[];
  reportFiles?: string[];
}

interface MonthlyCategoryRow {
  categoryId: string;
  categoryName: string;
  amountMinor: bigint;
  percentage: number;
  barWidth: number;
  transactionCount: number;
}

interface MonthlyInterestFeeRow {
  kind: 'interest-paid' | 'fees' | 'interest-received' | 'tax';
  label: string;
  direction: 'out' | 'in';
  amountMinor: bigint;
}

interface MonthlyAccountCashFlow {
  accountKey: string;
  provider: string;
  label: string;
  isCard: boolean;
  inflowMinor: bigint;
  outflowMinor: bigint;
  netMinor: bigint;
}

interface MonthlyUntrackedAccount {
  label: string;
  amountMinor: bigint;
  count: number;
}

export interface MonthlyDailyCashFlow {
  day: number;
  inflowMinor: bigint;
  outflowMinor: bigint;
  inflowCount: number;
  outflowCount: number;
}

export interface MonthlySummaryVM {
  month: string;
  currency: string;
  project: string;
  hasMonthCurrencyData: boolean;
  expense: {
    totalMinor: bigint;
    transactionCount: number;
    interestFeeIncludedMinor: bigint;
    categories: MonthlyCategoryRow[];
    categoryTotalMinor: bigint;
  };
  income: {
    totalMinor: bigint;
    transactionCount: number;
  };
  cashFlow: {
    combined: { inflowMinor: bigint; outflowMinor: bigint; netMinor: bigint };
    accounts: MonthlyAccountCashFlow[];
    principalRepaymentMinor: bigint;
    /** Arus kas terverifikasi per tanggal kalender, termasuk hari tanpa transaksi. */
    daily: MonthlyDailyCashFlow[];
  };
  interestFee: {
    rows: MonthlyInterestFeeRow[];
    outgoingMinor: bigint;
    incomingMinor: bigint;
  };
  untracked: {
    totalMinor: bigint;
    transactionCount: number;
    accounts: MonthlyUntrackedAccount[];
  };
  withdrawal: {
    totalMinor: bigint;
    transactionCount: number;
    accounts: MonthlyUntrackedAccount[];
  };
  provisionalReasons: MonthlyProvisionalReason[];
  coverage: {
    reportCount: number;
    reportKeys: string[];
    pendingReviewCount: number;
    pendingDuplicateCount: number;
    pendingMatchCount: number;
    pendingTransferCount: number;
  };
}

interface MonthlyCandidateRef {
  date: string;
  amount: { currency: string };
}

export interface MonthlyAnalysisInput {
  events: readonly CanonicalEvent[];
  rules: Rules;
  ownership: OwnershipAnalysis;
  reports: readonly AnalysisReport[];
  month: string;
  currency: string;
  project: string;
  duplicates?: readonly MonthlyCandidateRef[];
  matches?: readonly MonthlyCandidateRef[];
  /** Jumlah keputusan tertunda seluruh antrean untuk footer cakupan. */
  pendingReviewTotal?: number;
}

const LONG_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

/** Tanggal panjang singkat, mis. "25 Des 2026". */
function formatLongDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  if (!year || !month || !day) return isoDate;
  const name = LONG_MONTHS[Number(month) - 1];
  return name ? `${Number(day)} ${name} ${year}` : isoDate;
}

interface IndexedStatement {
  report: AnalysisReport;
  statement: Statement;
  card: boolean;
}

interface ReportIndex {
  statements: IndexedStatement[];
  cardAccountKeys: Set<string>;
}

function buildReportIndex(reports: readonly AnalysisReport[]): ReportIndex {
  const statements: IndexedStatement[] = [];
  const cardAccountKeys = new Set<string>();
  for (const report of reports) {
    for (const statement of report.result.statements) {
      if (statement.kind === 'estimate') continue;
      const card = statementIsCard(statement);
      if (card) cardAccountKeys.add(statementAccountKey(statement));
      statements.push({ report, statement, card });
    }
  }
  return { statements, cardAccountKeys };
}

/**
 * Ringkasan bulanan: Pengeluaran menurut Tanggal belanja, Arus kas menurut tanggal
 * perpindahan dana, Bunga & biaya terpisah, Dana belum terlacak, dan alasan Hasil sementara.
 * Angka dari laporan gagal validasi ditahan dari seluruh total terverifikasi.
 */
export function analyzeMonthly(input: MonthlyAnalysisInput): MonthlySummaryVM {
  const { events, rules, ownership, reports, month, currency, project } = input;
  const reportIndex = buildReportIndex(reports);
  const mismatchKeys = mismatchedReportKeys(reports);
  const verifiedEvents = events.filter((event) => !isEventMismatched(event, mismatchKeys));
  const repaymentIds = cardRepaymentEventIds(verifiedEvents);
  const rawRepaymentIds = cardRepaymentEventIds(events);

  const roleById = new Map<string, AnalysisRole>();
  for (const event of verifiedEvents) {
    if (event.amount.currency !== currency) continue;
    roleById.set(
      event.id,
      resolveAnalysisRole(event, ownership.classifications[event.id], rules, repaymentIds),
    );
  }
  const rawRoleById = new Map<string, AnalysisRole>();
  for (const event of events) {
    if (event.amount.currency !== currency) continue;
    rawRoleById.set(
      event.id,
      resolveAnalysisRole(event, ownership.classifications[event.id], rules, rawRepaymentIds),
    );
  }

  const allMonthEvents = events.filter(
    (event) => event.amount.currency === currency && event.date.slice(0, 7) === month,
  );
  const monthEvents = verifiedEvents.filter(
    (event) => event.amount.currency === currency && event.date.slice(0, 7) === month,
  );

  interface AccountAccumulator {
    accountKey: string;
    provider: string;
    label: string;
    isCard: boolean;
    isWallet: boolean;
    inflowMinor: bigint;
    outflowMinor: bigint;
  }

  const accounts = new Map<string, AccountAccumulator>();
  const accountFor = (event: CanonicalEvent): AccountAccumulator => {
    const existing = accounts.get(event.accountKey);
    if (existing) return existing;
    const created: AccountAccumulator = {
      accountKey: event.accountKey,
      provider: event.provider,
      label: fallbackAccountLabel(event),
      isCard: eventIsCard(event, reportIndex.cardAccountKeys),
      isWallet: eventIsWallet(event),
      inflowMinor: 0n,
      outflowMinor: 0n,
    };
    accounts.set(event.accountKey, created);
    return created;
  };

  const categoryAmounts = new Map<string, { amountMinor: bigint; count: number }>();
  const untrackedByAccount = new Map<string, { amountMinor: bigint; count: number }>();
  const withdrawalByAccount = new Map<string, { amountMinor: bigint; count: number }>();

  let expenseTotal = 0n;
  let expenseCount = 0;
  let expenseInterestFeeIncluded = 0n;
  let incomeTotal = 0n;
  let incomeCount = 0;
  let combinedInflow = 0n;
  let combinedOutflow = 0n;
  let untrackedTotal = 0n;
  let untrackedCount = 0;
  let withdrawalTotal = 0n;
  let withdrawalCount = 0;
  let bungaDibayar = 0n;
  let biaya = 0n;
  let bungaDiterima = 0n;
  let pajakBunga = 0n;

  const repaymentDebitsInMonth: CanonicalEvent[] = [];
  const repaymentCreditsInMonth: CanonicalEvent[] = [];
  const repaymentLegs = matchCardRepaymentLegs(verifiedEvents, repaymentIds, currency);

  // Mutasi harian mengikuti definisi yang sama dengan combined inflow/outflow:
  // pengeluaran kartu bukan Cash out sampai pelunasan, transfer internal dikecualikan.
  const dailyCashFlow: MonthlyDailyCashFlow[] = /^\d{4}-\d{2}$/.test(month)
    ? Array.from({ length: daysInMonth(month) }, (_, index) => ({
        day: index + 1,
        inflowMinor: 0n,
        outflowMinor: 0n,
        inflowCount: 0,
        outflowCount: 0,
      }))
    : [];
  const dailyEntry = (event: CanonicalEvent): MonthlyDailyCashFlow | undefined =>
    dailyCashFlow[Number(event.date.slice(8, 10)) - 1];
  const recordDailyIn = (event: CanonicalEvent, magnitude: bigint): void => {
    const entry = dailyEntry(event);
    if (!entry) return;
    entry.inflowMinor += magnitude;
    entry.inflowCount += 1;
  };
  const recordDailyOut = (event: CanonicalEvent, magnitude: bigint): void => {
    const entry = dailyEntry(event);
    if (!entry) return;
    entry.outflowMinor += magnitude;
    entry.outflowCount += 1;
  };

  for (const event of monthEvents) {
    const role = roleById.get(event.id);
    if (!role) continue;
    const magnitude = absMinor(event);
    const account = accountFor(event);
    const isCard = account.isCard;

    if (EXPENSE_ANALYSIS_ROLES.has(role)) {
      if (role === 'interest-paid') bungaDibayar += magnitude;
      else if (role === 'fee') biaya += magnitude;
      else if (role === 'tax') pajakBunga += magnitude;
      if (projectMatches(event, rules, project)) {
        expenseTotal += magnitude;
        expenseCount += 1;
        if (role !== 'expense-shopping') {
          expenseInterestFeeIncluded += magnitude;
        } else {
          const resolved = resolveCategory(event, rules);
          const bucket = categoryAmounts.get(resolved.categoryId) ?? {
            amountMinor: 0n,
            count: 0,
          };
          bucket.amountMinor += magnitude;
          bucket.count += 1;
          categoryAmounts.set(resolved.categoryId, bucket);
        }
      }
      if (!isCard) {
        account.outflowMinor += magnitude;
        combinedOutflow += magnitude;
        recordDailyOut(event, magnitude);
      }
      continue;
    }

    if (role === 'income') {
      incomeTotal += magnitude;
      incomeCount += 1;
      account.inflowMinor += magnitude;
      combinedInflow += magnitude;
      recordDailyIn(event, magnitude);
      continue;
    }

    if (role === 'interest-received') {
      bungaDiterima += magnitude;
      account.inflowMinor += magnitude;
      combinedInflow += magnitude;
      recordDailyIn(event, magnitude);
      continue;
    }

    if (role === 'internal-transfer') {
      if (event.kind === 'debit') account.outflowMinor += magnitude;
      else account.inflowMinor += magnitude;
      continue;
    }

    if (role === 'untracked') {
      untrackedTotal += magnitude;
      untrackedCount += 1;
      const bucket = untrackedByAccount.get(account.accountKey) ?? {
        amountMinor: 0n,
        count: 0,
      };
      bucket.amountMinor += magnitude;
      bucket.count += 1;
      untrackedByAccount.set(account.accountKey, bucket);
      account.outflowMinor += magnitude;
      combinedOutflow += magnitude;
      recordDailyOut(event, magnitude);
      continue;
    }

    if (role === 'withdrawal') {
      withdrawalTotal += magnitude;
      withdrawalCount += 1;
      const bucket = withdrawalByAccount.get(account.accountKey) ?? {
        amountMinor: 0n,
        count: 0,
      };
      bucket.amountMinor += magnitude;
      bucket.count += 1;
      withdrawalByAccount.set(account.accountKey, bucket);
      account.outflowMinor += magnitude;
      combinedOutflow += magnitude;
      recordDailyOut(event, magnitude);
      continue;
    }

    if (role === 'needs-review') {
      account.outflowMinor += magnitude;
      combinedOutflow += magnitude;
      recordDailyOut(event, magnitude);
      continue;
    }

    if (role === 'principal-repayment') {
      if (event.kind === 'debit') {
        account.outflowMinor += magnitude;
        repaymentDebitsInMonth.push(event);
        recordDailyOut(event, magnitude);
      } else {
        account.inflowMinor += magnitude;
        repaymentCreditsInMonth.push(event);
        if (!repaymentLegs.matchedCreditIds.has(event.id)) {
          recordDailyOut(event, magnitude);
        }
      }
    }
  }

  let principalRepaymentMinor = 0n;
  for (const event of repaymentDebitsInMonth) principalRepaymentMinor += absMinor(event);
  for (const event of repaymentCreditsInMonth) {
    if (!repaymentLegs.matchedCreditIds.has(event.id)) principalRepaymentMinor += absMinor(event);
  }
  combinedOutflow += principalRepaymentMinor;

  const labelMap = disambiguateAccountLabels(
    [...accounts.values()].map((account) => ({
      accountKey: account.accountKey,
      label: account.label,
      provider: account.provider,
    })),
  );
  for (const account of accounts.values()) {
    account.label = labelMap.get(account.accountKey) ?? account.label;
  }

  const builtInOrder = new Map(BUILT_IN_CATEGORIES.map((category, index) => [category.id, index]));
  let categoryTotal = 0n;
  for (const bucket of categoryAmounts.values()) categoryTotal += bucket.amountMinor;
  const maxCategory = [...categoryAmounts.values()].reduce(
    (max, bucket) => (bucket.amountMinor > max ? bucket.amountMinor : max),
    0n,
  );
  const categories: MonthlyCategoryRow[] = [...categoryAmounts.entries()]
    .map(([categoryId, bucket]) => ({
      categoryId,
      categoryName: categoryName(categoryId) ?? 'Lainnya',
      amountMinor: bucket.amountMinor,
      percentage:
        categoryTotal > 0n
          ? Number((bucket.amountMinor * 100n + categoryTotal / 2n) / categoryTotal)
          : 0,
      barWidth: maxCategory > 0n ? Number((bucket.amountMinor * 100n) / maxCategory) : 0,
      transactionCount: bucket.count,
    }))
    .sort(
      (a, b) =>
        (b.amountMinor > a.amountMinor ? 1 : b.amountMinor < a.amountMinor ? -1 : 0) ||
        (builtInOrder.get(a.categoryId) ?? 99) - (builtInOrder.get(b.categoryId) ?? 99),
    );

  const interestFeeRows: MonthlyInterestFeeRow[] = [];
  if (bungaDibayar > 0n) {
    interestFeeRows.push({
      kind: 'interest-paid',
      label: 'Bunga dibayar',
      direction: 'out',
      amountMinor: bungaDibayar,
    });
  }
  if (biaya > 0n) {
    interestFeeRows.push({
      kind: 'fees',
      label: 'Biaya',
      direction: 'out',
      amountMinor: biaya,
    });
  }
  if (bungaDiterima > 0n) {
    interestFeeRows.push({
      kind: 'interest-received',
      label: 'Bunga diterima',
      direction: 'in',
      amountMinor: bungaDiterima,
    });
  }
  if (pajakBunga > 0n) {
    interestFeeRows.push({
      kind: 'tax',
      label: 'Pajak bunga',
      direction: 'out',
      amountMinor: pajakBunga,
    });
  }
  const interestFeeOutgoing = bungaDibayar + biaya + pajakBunga;

  const accountRank = (account: AccountAccumulator): number =>
    account.isCard ? 2 : account.isWallet ? 1 : 0;
  const accountsList: MonthlyAccountCashFlow[] = [...accounts.values()]
    .filter((account) => account.inflowMinor > 0n || account.outflowMinor > 0n)
    .sort(
      (a, b) =>
        accountRank(a) - accountRank(b) ||
        a.label.localeCompare(b.label, 'id') ||
        a.accountKey.localeCompare(b.accountKey),
    )
    .map((account) => ({
      accountKey: account.accountKey,
      provider: account.provider,
      label: account.label,
      isCard: account.isCard,
      inflowMinor: account.inflowMinor,
      outflowMinor: account.outflowMinor,
      netMinor: account.inflowMinor - account.outflowMinor,
    }));

  const untrackedAccounts: MonthlyUntrackedAccount[] = [...untrackedByAccount.entries()]
    .map(([accountKey, bucket]) => ({
      label: accounts.get(accountKey)?.label ?? accountKey,
      amountMinor: bucket.amountMinor,
      count: bucket.count,
    }))
    .sort(
      (a, b) =>
        (b.amountMinor > a.amountMinor ? 1 : b.amountMinor < a.amountMinor ? -1 : 0) ||
        a.label.localeCompare(b.label, 'id'),
    );
  const withdrawalAccounts: MonthlyUntrackedAccount[] = [...withdrawalByAccount.entries()]
    .map(([accountKey, bucket]) => ({
      label: accounts.get(accountKey)?.label ?? accountKey,
      amountMinor: bucket.amountMinor,
      count: bucket.count,
    }))
    .sort(
      (a, b) =>
        (b.amountMinor > a.amountMinor ? 1 : b.amountMinor < a.amountMinor ? -1 : 0) ||
        a.label.localeCompare(b.label, 'id'),
    );

  const reportKeys = [
    ...new Set(
      allMonthEvents.flatMap((event) => event.evidence.map((evidence) => evidence.reportKey)),
    ),
  ].sort();

  const relevantStatements = reportIndex.statements.filter(
    (item) => item.statement.currency === currency && statementCoversMonth(item.statement, month),
  );

  // Cakupan diperiksa per rekening/sumber, bukan sekadar salah satu laporan penuh.
  const statementsByAccount = new Map<string, IndexedStatement[]>();
  for (const item of reportIndex.statements) {
    if (item.statement.currency !== currency) continue;
    const key = statementAccountKey(item.statement);
    const list = statementsByAccount.get(key) ?? [];
    list.push(item);
    statementsByAccount.set(key, list);
  }
  const incompleteAccountItems: IndexedStatement[] = [];
  const coveredDaysByAccount = new Map<string, Set<number>>();
  for (const [accountKey, items] of statementsByAccount) {
    const covered = new Set<number>();
    for (const item of items) {
      for (const day of statementCoveredDays(item.statement, month)) covered.add(day);
    }
    coveredDaysByAccount.set(accountKey, covered);
    if (covered.size < daysInMonth(month)) incompleteAccountItems.push(...items);
  }
  const hasFullCoverage = statementsByAccount.size > 0 && incompleteAccountItems.length === 0;
  const coverageReportKeys = [
    ...new Set(
      relevantStatements.length > 0
        ? relevantStatements.map((item) => item.report.key)
        : incompleteAccountItems.map((item) => item.report.key),
    ),
  ];
  const coverageReportFiles = [
    ...new Set(
      relevantStatements.length > 0
        ? relevantStatements.map((item) => item.report.result.fileName)
        : incompleteAccountItems.map((item) => item.report.result.fileName),
    ),
  ];

  const pendingDuplicateCount = (input.duplicates ?? []).filter(
    (candidate) => candidate.date.startsWith(month) && candidate.amount.currency === currency,
  ).length;
  const pendingMatchCount = (input.matches ?? []).filter(
    (candidate) => candidate.date.startsWith(month) && candidate.amount.currency === currency,
  ).length;
  const pendingTransferCount = allMonthEvents.filter(
    (event) => rawRoleById.get(event.id) === 'needs-review',
  ).length;

  const provisionalReasons: MonthlyProvisionalReason[] = [];
  const hasMonthCurrencyData = allMonthEvents.length > 0;

  if (!hasMonthCurrencyData) {
    if (!hasFullCoverage) {
      provisionalReasons.push({
        kind: 'coverage-gap',
        message:
          'Belum ada data laporan untuk sebagian atau seluruh bulan ini. Ringkasan hanya mencakup periode yang datanya tersedia.',
        action: relevantStatements.length > 0 ? 'lihat-laporan' : 'tambah-laporan',
        ...(coverageReportKeys.length > 0 ? { reportKeys: coverageReportKeys } : {}),
      });
    }
  } else {
    if (!hasFullCoverage) {
      provisionalReasons.push({
        kind: 'coverage-gap',
        message:
          'Belum ada data laporan untuk sebagian atau seluruh bulan ini. Ringkasan hanya mencakup periode yang datanya tersedia.',
        action: relevantStatements.length > 0 ? 'lihat-laporan' : 'tambah-laporan',
        ...(coverageReportKeys.length > 0 ? { reportKeys: coverageReportKeys } : {}),
        ...(coverageReportFiles.length > 0 ? { reportFiles: coverageReportFiles } : {}),
      });
    }

    const mismatchKeysInMonth: string[] = [];
    const mismatchFiles: string[] = [];
    for (const item of relevantStatements) {
      if (!isStatementMismatched(item.report, item.statement)) continue;
      if (!mismatchKeysInMonth.includes(item.report.key)) {
        mismatchKeysInMonth.push(item.report.key);
        mismatchFiles.push(item.report.result.fileName);
      }
    }
    if (mismatchKeysInMonth.length > 0) {
      provisionalReasons.push({
        kind: 'balance-mismatch',
        message:
          'Saldo awal, uang masuk, dan uang keluar di salah satu laporan tidak sesuai dengan saldo akhirnya. Angka yang bermasalah belum masuk total terverifikasi.',
        action: 'lihat-laporan',
        reportKeys: mismatchKeysInMonth,
        reportFiles: mismatchFiles,
      });
    }

    const cutoffs = new Map<string, { keys: string[]; files: string[] }>();
    for (const [accountKey, items] of statementsByAccount) {
      const cardItems = items.filter(
        (item) => item.card && statementCoversMonth(item.statement, month),
      );
      if (cardItems.length === 0) continue;
      const covered = coveredDaysByAccount.get(accountKey) ?? new Set<number>();
      const totalDays = daysInMonth(month);
      for (const item of cardItems) {
        const endDate = item.statement.period?.endDate;
        const statementDate = item.statement.billing?.statementDate;
        const cutoff =
          endDate && endDate.startsWith(month)
            ? endDate
            : statementDate && statementDate.startsWith(month)
              ? statementDate
              : undefined;
        if (!cutoff || cutoff >= monthEnd(month)) continue;
        const cutoffDay = Number(cutoff.slice(8, 10));
        let remainderCovered = true;
        for (let day = cutoffDay + 1; day <= totalDays; day += 1) {
          if (!covered.has(day)) {
            remainderCovered = false;
            break;
          }
        }
        if (remainderCovered) continue;
        const bucket = cutoffs.get(cutoff) ?? { keys: [], files: [] };
        if (!bucket.keys.includes(item.report.key)) {
          bucket.keys.push(item.report.key);
          bucket.files.push(item.report.result.fileName);
        }
        cutoffs.set(cutoff, bucket);
      }
    }
    for (const [cutoff, bucket] of [...cutoffs.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      provisionalReasons.push({
        kind: 'billing-cutoff',
        message: `Tagihan kartu ini mencakup transaksi sampai ${formatLongDate(cutoff)}. Belanja setelah tanggal itu mungkin belum tercakup dalam ringkasan.`,
        action: 'lihat-laporan',
        reportKeys: bucket.keys,
        reportFiles: bucket.files,
      });
    }

    const repaymentEvents = allMonthEvents.filter(
      (event) => rawRoleById.get(event.id) === 'principal-repayment',
    );
    if (repaymentEvents.length > 0) {
      const previous = previousMonth(month);
      const cycleStatements = reportIndex.statements.filter(
        (item) =>
          item.statement.currency === currency &&
          (statementCoversMonth(item.statement, month) ||
            statementCoversMonth(item.statement, previous)),
      );
      const hasCardPurchaseDetails = cycleStatements.some(
        (item) =>
          item.card &&
          item.statement.rows.some(
            (row) =>
              row.entryType === 'purchase' &&
              (row.date.startsWith(month) || row.date.startsWith(previous)),
          ),
      );
      // Peringatan per berkas (mis. tagihan November hanya berisi pelunasan) tidak
      // cukup bila rincian pembelian tersedia di bulan/siklus sebelumnya.
      if (!hasCardPurchaseDetails) {
        const cardStatements = cycleStatements.filter((item) => item.card);
        const cardKeys = [...new Set(cardStatements.map((item) => item.report.key))];
        const cardFiles = [...new Set(cardStatements.map((item) => item.report.result.fileName))];
        provisionalReasons.push({
          kind: 'repayment-without-details',
          message:
            'Pelunasan kartu tercatat di Arus kas. Rincian kartu belum tersedia, sehingga tanggal dan nominal belanjanya belum bisa diperiksa.',
          action: 'lihat-laporan',
          ...(cardKeys.length > 0 ? { reportKeys: cardKeys, reportFiles: cardFiles } : {}),
        });
      }
    }

    if (pendingDuplicateCount > 0) {
      provisionalReasons.push({
        kind: 'pending-duplicates',
        message: `${pendingDuplicateCount} kandidat duplikat belum ditinjau. Untuk sementara, masing-masing dihitung terpisah.`,
        action: 'buka-tinjauan',
      });
    }
    if (pendingMatchCount > 0) {
      provisionalReasons.push({
        kind: 'pending-matches',
        message: `${pendingMatchCount} pasangan GoPay-Gojek belum ditinjau.`,
        action: 'buka-tinjauan',
      });
    }
    if (pendingTransferCount > 0) {
      provisionalReasons.push({
        kind: 'pending-transfers',
        message: `${pendingTransferCount} transfer keluar belum ditandai dan ditampilkan sebagai Perlu ditinjau di Arus kas.`,
        action: 'buka-tinjauan',
      });
    }
  }

  const pendingTotal =
    input.pendingReviewTotal ?? pendingDuplicateCount + pendingMatchCount + pendingTransferCount;

  return {
    month,
    currency,
    project,
    hasMonthCurrencyData,
    expense: {
      totalMinor: expenseTotal,
      transactionCount: expenseCount,
      interestFeeIncludedMinor: expenseInterestFeeIncluded,
      categories,
      categoryTotalMinor: categoryTotal,
    },
    income: {
      totalMinor: incomeTotal,
      transactionCount: incomeCount,
    },
    cashFlow: {
      combined: {
        inflowMinor: combinedInflow,
        outflowMinor: combinedOutflow,
        netMinor: combinedInflow - combinedOutflow,
      },
      accounts: accountsList,
      principalRepaymentMinor,
      daily: dailyCashFlow,
    },
    interestFee: {
      rows: interestFeeRows,
      outgoingMinor: interestFeeOutgoing,
      incomingMinor: bungaDiterima,
    },
    untracked: {
      totalMinor: untrackedTotal,
      transactionCount: untrackedCount,
      accounts: untrackedAccounts,
    },
    withdrawal: {
      totalMinor: withdrawalTotal,
      transactionCount: withdrawalCount,
      accounts: withdrawalAccounts,
    },
    provisionalReasons,
    coverage: {
      reportCount: reportKeys.length,
      reportKeys,
      pendingReviewCount: pendingTotal,
      pendingDuplicateCount,
      pendingMatchCount,
      pendingTransferCount,
    },
  };
}
