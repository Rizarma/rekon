import { BUILT_IN_CATEGORIES, categoryName, resolveCategory } from './categories';
import type { AnalysisReport, CanonicalEvent } from './events';
import type { OwnershipAnalysis } from './ownership';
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

export interface MonthlyProvisionalReason {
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

type MonthlyRole =
  | 'expense-shopping'
  | 'interest-paid'
  | 'fee'
  | 'tax'
  | 'interest-received'
  | 'income'
  | 'internal-transfer'
  | 'untracked'
  | 'needs-review'
  | 'principal-repayment';

const EXPENSE_ROLES: ReadonlySet<MonthlyRole> = new Set([
  'expense-shopping',
  'interest-paid',
  'fee',
  'tax',
]);

const FEE_LIKE_WORD = /\b(?:BIAYA\s+ADMIN|BIAYA\s+ADMINISTRASI|ADMINISTRASI|DENDA|MATERAI)\b/i;
const CARD_VARIANT_WORD = /tagihan|billing|kartu[- ]kredit|credit[- ]card/i;
const WALLET_WORD = /gopay|gojek|dompet|jago|ovo|dana|shopeepay/i;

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

function absMinor(event: CanonicalEvent): bigint {
  const minor = BigInt(event.amount.minor);
  return minor < 0n ? -minor : minor;
}

function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split('-').map(Number);
  if (!year || !monthNumber) return 31;
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

function monthEnd(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
}

/** Tanggal panjang singkat, mis. "25 Des 2026". */
function formatLongDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  if (!year || !month || !day) return isoDate;
  const name = LONG_MONTHS[Number(month) - 1];
  return name ? `${Number(day)} ${name} ${year}` : isoDate;
}

function dayNumber(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function statementAccountKey(statement: Statement): string {
  const provider = statement.provider.trim().toLowerCase();
  const account = (statement.account ?? statement.variant).trim().toLowerCase();
  return `${provider}::${account}::${statement.currency.toUpperCase()}::${statement.cardLast4 ?? ''}`;
}

function statementIsCard(statement: Statement): boolean {
  if (statement.billing !== undefined || statement.cardLast4 !== undefined) return true;
  return CARD_VARIANT_WORD.test(statement.variant);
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

function statementCoversMonth(statement: Statement, month: string): boolean {
  if (statement.period?.months?.includes(month)) return true;
  const start = statement.period?.startDate;
  const end = statement.period?.endDate;
  if (start && end) return start.slice(0, 7) <= month && end.slice(0, 7) >= month;
  if (start) return start.slice(0, 7) <= month;
  if (end) return end.slice(0, 7) >= month;
  return statement.rows.some((row) => row.date.startsWith(month));
}

function statementCoversFullMonth(statement: Statement, month: string): boolean {
  if (!statementCoversMonth(statement, month)) return false;
  const start = statement.period?.startDate;
  const end = statement.period?.endDate;
  if (start && start > `${month}-01`) return false;
  if (end && end < monthEnd(month)) return false;
  return true;
}

function eventIsCard(event: CanonicalEvent, index: ReportIndex): boolean {
  if (index.cardAccountKeys.has(event.accountKey)) return true;
  if (CARD_VARIANT_WORD.test(event.variant)) return true;
  return /kartu/i.test(event.provider) && /kartu/i.test(event.account ?? '');
}

function eventIsWallet(event: CanonicalEvent): boolean {
  return WALLET_WORD.test(event.provider) || WALLET_WORD.test(event.variant);
}

function fallbackAccountLabel(event: CanonicalEvent): string {
  const account = event.account?.trim();
  if (account) return account;
  const name = [event.provider, event.variant].filter(Boolean).join(' · ');
  return name || 'Rekening';
}

function projectMatches(event: CanonicalEvent, rules: Rules, project: string): boolean {
  if (project === 'semua') return true;
  const tag = rules.projectTags?.[event.id];
  if (project === 'tanpa') return !tag;
  return tag === project;
}

function roleFor(
  event: CanonicalEvent,
  ownershipClass: string | undefined,
  rules: Rules,
): MonthlyRole {
  if (event.entryType === 'repayment') return 'principal-repayment';
  if (ownershipClass === 'internal-transfer') return 'internal-transfer';
  if (ownershipClass === 'untracked') return 'untracked';
  if (ownershipClass === 'needs-review') return 'needs-review';
  if (ownershipClass === 'income') {
    if (event.entryType === 'interest') return 'interest-received';
    return 'income';
  }
  if (event.entryType === 'interest') return 'interest-paid';
  if (event.entryType === 'tax') return 'tax';
  if (event.entryType === 'fee') return 'fee';
  const resolved = resolveCategory(event, rules);
  if (resolved.categoryId === 'biaya-administrasi') return 'fee';
  if (FEE_LIKE_WORD.test(event.description)) return 'fee';
  return 'expense-shopping';
}

/** Pasangkan sisi kredit pelunasan kartu dengan sisi debitnya agar Arus kas gabungan tidak menghitung dua kali. */
function matchedRepaymentCreditIds(
  events: readonly CanonicalEvent[],
  currency: string,
): Set<string> {
  const debits = events
    .filter(
      (event) =>
        event.amount.currency === currency &&
        event.entryType === 'repayment' &&
        event.kind === 'debit',
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const credits = events
    .filter(
      (event) =>
        event.amount.currency === currency &&
        event.entryType === 'repayment' &&
        event.kind === 'credit',
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const usedDebits = new Set<string>();
  const matched = new Set<string>();
  for (const credit of credits) {
    const creditDay = dayNumber(credit.date);
    const creditAbs = absMinor(credit);
    const debit = debits.find((candidate) => {
      if (usedDebits.has(candidate.id)) return false;
      if (absMinor(candidate) !== creditAbs) return false;
      const diff = Math.abs(dayNumber(candidate.date) - creditDay);
      return Number.isFinite(diff) && diff <= 3;
    });
    if (!debit) continue;
    usedDebits.add(debit.id);
    matched.add(credit.id);
  }
  return matched;
}

/**
 * Ringkasan bulanan: Pengeluaran menurut Tanggal belanja, Arus kas menurut tanggal
 * perpindahan dana, Bunga & biaya terpisah, Dana belum terlacak, dan alasan Hasil sementara.
 */
export function analyzeMonthly(input: MonthlyAnalysisInput): MonthlySummaryVM {
  const { events, rules, ownership, reports, month, currency, project } = input;
  const reportIndex = buildReportIndex(reports);
  const monthEvents = events.filter(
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
      isCard: eventIsCard(event, reportIndex),
      isWallet: eventIsWallet(event),
      inflowMinor: 0n,
      outflowMinor: 0n,
    };
    accounts.set(event.accountKey, created);
    return created;
  };

  const categoryAmounts = new Map<string, { amountMinor: bigint; count: number }>();
  const untrackedByAccount = new Map<
    string,
    { label: string; amountMinor: bigint; count: number }
  >();

  let expenseTotal = 0n;
  let expenseCount = 0;
  let expenseInterestFeeIncluded = 0n;
  let incomeTotal = 0n;
  let incomeCount = 0;
  let combinedInflow = 0n;
  let combinedOutflow = 0n;
  let untrackedTotal = 0n;
  let untrackedCount = 0;
  let bungaDibayar = 0n;
  let biaya = 0n;
  let bungaDiterima = 0n;
  let pajakBunga = 0n;

  const repaymentDebitsInMonth: CanonicalEvent[] = [];
  const repaymentCreditsInMonth: CanonicalEvent[] = [];
  const matchedCredits = matchedRepaymentCreditIds(events, currency);

  const roleById = new Map<string, MonthlyRole>();
  for (const event of events) {
    if (event.amount.currency !== currency) continue;
    roleById.set(event.id, roleFor(event, ownership.classifications[event.id], rules));
  }

  for (const event of monthEvents) {
    const role =
      roleById.get(event.id) ?? roleFor(event, ownership.classifications[event.id], rules);
    const magnitude = absMinor(event);
    const account = accountFor(event);
    const isCard = account.isCard;

    if (EXPENSE_ROLES.has(role)) {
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
      }
      continue;
    }

    if (role === 'income') {
      incomeTotal += magnitude;
      incomeCount += 1;
      account.inflowMinor += magnitude;
      combinedInflow += magnitude;
      continue;
    }

    if (role === 'interest-received') {
      bungaDiterima += magnitude;
      account.inflowMinor += magnitude;
      combinedInflow += magnitude;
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
        label: account.label,
        amountMinor: 0n,
        count: 0,
      };
      bucket.amountMinor += magnitude;
      bucket.count += 1;
      untrackedByAccount.set(account.accountKey, bucket);
      account.outflowMinor += magnitude;
      combinedOutflow += magnitude;
      continue;
    }

    if (role === 'needs-review') {
      account.outflowMinor += magnitude;
      combinedOutflow += magnitude;
      continue;
    }

    if (role === 'principal-repayment') {
      if (event.kind === 'debit') {
        account.outflowMinor += magnitude;
        repaymentDebitsInMonth.push(event);
      } else {
        account.inflowMinor += magnitude;
        repaymentCreditsInMonth.push(event);
      }
    }
  }

  let principalRepaymentMinor = 0n;
  for (const event of repaymentDebitsInMonth) principalRepaymentMinor += absMinor(event);
  for (const event of repaymentCreditsInMonth) {
    if (!matchedCredits.has(event.id)) principalRepaymentMinor += absMinor(event);
  }
  combinedOutflow += principalRepaymentMinor;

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

  const untrackedAccounts: MonthlyUntrackedAccount[] = [...untrackedByAccount.values()].sort(
    (a, b) =>
      (b.amountMinor > a.amountMinor ? 1 : b.amountMinor < a.amountMinor ? -1 : 0) ||
      a.label.localeCompare(b.label, 'id'),
  );

  const reportKeys = [
    ...new Set(
      monthEvents.flatMap((event) => event.evidence.map((evidence) => evidence.reportKey)),
    ),
  ].sort();

  const relevantStatements = reportIndex.statements.filter(
    (item) => item.statement.currency === currency && statementCoversMonth(item.statement, month),
  );
  const hasFullCoverage = reportIndex.statements.some(
    (item) =>
      item.statement.currency === currency && statementCoversFullMonth(item.statement, month),
  );

  const pendingDuplicateCount = (input.duplicates ?? []).filter(
    (candidate) => candidate.date.startsWith(month) && candidate.amount.currency === currency,
  ).length;
  const pendingMatchCount = (input.matches ?? []).filter(
    (candidate) => candidate.date.startsWith(month) && candidate.amount.currency === currency,
  ).length;
  const pendingTransferCount = monthEvents.filter(
    (event) => roleById.get(event.id) === 'needs-review',
  ).length;

  const provisionalReasons: MonthlyProvisionalReason[] = [];
  const hasMonthCurrencyData = monthEvents.length > 0;

  if (!hasMonthCurrencyData) {
    if (!hasFullCoverage) {
      provisionalReasons.push({
        kind: 'coverage-gap',
        message:
          'Belum ada data laporan untuk sebagian atau seluruh bulan ini. Ringkasan hanya mencakup periode yang datanya tersedia.',
        action: relevantStatements.length > 0 ? 'lihat-laporan' : 'tambah-laporan',
        ...(relevantStatements.length > 0
          ? { reportKeys: [...new Set(relevantStatements.map((item) => item.report.key))] }
          : {}),
      });
    }
  } else {
    if (!hasFullCoverage) {
      provisionalReasons.push({
        kind: 'coverage-gap',
        message:
          'Belum ada data laporan untuk sebagian atau seluruh bulan ini. Ringkasan hanya mencakup periode yang datanya tersedia.',
        action: relevantStatements.length > 0 ? 'lihat-laporan' : 'tambah-laporan',
        ...(relevantStatements.length > 0
          ? {
              reportKeys: [...new Set(relevantStatements.map((item) => item.report.key))],
              reportFiles: [
                ...new Set(relevantStatements.map((item) => item.report.result.fileName)),
              ],
            }
          : {}),
      });
    }

    const mismatchKeys: string[] = [];
    const mismatchFiles: string[] = [];
    for (const item of relevantStatements) {
      const hasMismatch =
        item.report.result.warnings.some((warning) => warning.code === 'balance-mismatch') ||
        item.statement.warnings.some((warning) => warning.code === 'balance-mismatch');
      if (!hasMismatch) continue;
      if (!mismatchKeys.includes(item.report.key)) {
        mismatchKeys.push(item.report.key);
        mismatchFiles.push(item.report.result.fileName);
      }
    }
    if (mismatchKeys.length > 0) {
      provisionalReasons.push({
        kind: 'balance-mismatch',
        message:
          'Saldo awal, uang masuk, dan uang keluar di salah satu laporan tidak sesuai dengan saldo akhirnya. Angka yang bermasalah belum masuk total terverifikasi.',
        action: 'lihat-laporan',
        reportKeys: mismatchKeys,
        reportFiles: mismatchFiles,
      });
    }

    const cutoffs = new Map<string, { keys: string[]; files: string[] }>();
    for (const item of relevantStatements) {
      if (!item.card) continue;
      const endDate = item.statement.period?.endDate;
      const statementDate = item.statement.billing?.statementDate;
      const cutoff =
        endDate && endDate.startsWith(month)
          ? endDate
          : statementDate && statementDate.startsWith(month)
            ? statementDate
            : undefined;
      if (!cutoff || cutoff >= monthEnd(month)) continue;
      const bucket = cutoffs.get(cutoff) ?? { keys: [], files: [] };
      if (!bucket.keys.includes(item.report.key)) {
        bucket.keys.push(item.report.key);
        bucket.files.push(item.report.result.fileName);
      }
      cutoffs.set(cutoff, bucket);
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

    const repaymentEvents = monthEvents.filter(
      (event) => roleById.get(event.id) === 'principal-repayment',
    );
    if (repaymentEvents.length > 0) {
      const hasWarning = relevantStatements.some(
        (item) =>
          item.statement.warnings.some(
            (warning) => warning.code === 'repayment-without-purchases',
          ) ||
          item.report.result.warnings.some(
            (warning) => warning.code === 'repayment-without-purchases',
          ),
      );
      const hasCardPurchaseDetails = relevantStatements.some(
        (item) =>
          item.card &&
          item.statement.rows.some(
            (row) => row.date.startsWith(month) && row.entryType === 'purchase',
          ),
      );
      if (hasWarning || !hasCardPurchaseDetails) {
        const cardKeys = [
          ...new Set(relevantStatements.filter((item) => item.card).map((item) => item.report.key)),
        ];
        const cardFiles = [
          ...new Set(
            relevantStatements
              .filter((item) => item.card)
              .map((item) => item.report.result.fileName),
          ),
        ];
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
