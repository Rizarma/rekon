import { BUILT_IN_CATEGORIES, resolveCategory } from './categories';
import type { AnalysisReport, CanonicalEvent, EvidenceRef } from './events';
import type { OwnershipAnalysis } from './ownership';
import {
  EXPENSE_ANALYSIS_ROLES,
  absMinor,
  cardRepaymentEventIds,
  disambiguateAccountLabels,
  eventIsCard,
  eventIsWallet,
  fallbackAccountLabel,
  isEventMismatched,
  matchCardRepaymentLegs,
  mismatchedReportKeys,
  projectMatches,
  resolveAnalysisRole,
  statementAccountKey,
  statementCoversMonth,
  statementIsCard,
  type AnalysisRole,
} from './shared';
import { formatMinor, type Statement } from '../model';
import type { Rules } from '../store';
import { CATEGORY_LABELS } from '../ui/categories';

type FlowNodeKind =
  | 'external-in'
  | 'account'
  | 'category'
  | 'untracked'
  | 'withdrawal'
  | 'card-principal'
  | 'interest-fee'
  | 'needs-review';

export type FlowLinkKind =
  | 'income'
  | 'expense'
  | 'internal-transfer'
  | 'principal-repayment'
  | 'interest-fee'
  | 'untracked'
  | 'withdrawal'
  | 'needs-review';

export interface FlowNodeVM {
  id: string;
  kind: FlowNodeKind;
  label: string;
  sublabel?: string;
  column: 0 | 1 | 2;
  amountMinor: bigint;
  currency: string;
  mixedFunding: boolean;
  order: number;
  provider?: string;
}

interface FlowFundingContext {
  eventId: string;
  date: string;
  label: string;
  amountMinor: bigint;
  kindLabel: string;
}

interface FlowTransactionVM {
  id: string;
  date: string;
  time?: string;
  description: string;
  amountMinor: bigint;
  currency: string;
  direction: 'in' | 'out' | 'neutral';
  kindLabel?: string;
  accountLabel?: string;
  counterpartAccountLabel?: string;
  evidence: EvidenceRef[];
  evidenceIncoming?: EvidenceRef[];
}

export interface FlowLinkVM {
  id: string;
  kind: FlowLinkKind;
  kindLabel: string;
  fromNodeId: string;
  toNodeId: string;
  amountMinor: bigint;
  currency: string;
  transactionCount: number;
  mixedFunding: boolean;
  periodStart?: string;
  periodEnd?: string;
  roleNote: string;
  uncertaintyNote?: string;
  fundingContext?: FlowFundingContext[];
  fundingSummary?: string;
  transactions: FlowTransactionVM[];
}

export interface FlowMapVM {
  month: string;
  currency: string;
  project: string;
  nodes: FlowNodeVM[];
  links: FlowLinkVM[];
  metrics: {
    expenseMinor: bigint;
    internalTransferMinor: bigint;
    mixedFundingAccountCount: number;
  };
  mixedFundingNote: string;
  hasFlows: boolean;
}

export interface FlowAnalysisInput {
  events: readonly CanonicalEvent[];
  rules: Rules;
  ownership: OwnershipAnalysis;
  reports: readonly AnalysisReport[];
  month: string;
  currency: string;
  project: string;
}

const ROLE_NOTES: Record<FlowLinkKind, string> = {
  income: 'This path shows income from outside your own accounts and wallets.',
  expense:
    'This path shows spending from this account or wallet to that destination. The amount is counted once in Spending.',
  'internal-transfer':
    'Internal transfer paths show money moving between your own accounts or wallets. The transfer amount does not add to combined Spending.',
  'principal-repayment': 'Credit card principal repayment. It reduces cash and debt, not Spending.',
  'interest-fee':
    'Interest or fees this month. Outgoing amounts are already included in Spending; interest received adds to cash.',
  untracked:
    'Cash withdrawn or moved to your own wallet without a decision yet. These funds are not counted as Spending.',
  withdrawal:
    'Cash withdrawn and held as cash on hand. It is not counted as Spending; you can change this marking if you later know how the cash was used.',
  'needs-review':
    'An outgoing transfer not yet marked as an internal transfer or not internal. For now it is not counted as Spending.',
};

const KIND_LABELS: Record<FlowLinkKind, string> = {
  income: 'Income',
  expense: 'Spending',
  'internal-transfer': 'Internal transfer',
  'principal-repayment': 'Card principal repayment',
  'interest-fee': 'Interest & fees',
  untracked: 'Untracked funds',
  withdrawal: 'Cash withdrawal',
  'needs-review': 'Needs review',
};

const KIND_ORDER: Record<FlowLinkKind, number> = {
  income: 0,
  'internal-transfer': 1,
  expense: 2,
  'interest-fee': 3,
  untracked: 4,
  withdrawal: 5,
  'needs-review': 6,
  'principal-repayment': 7,
};

const MIXED_FUNDING_NOTE =
  'Funds from several sources are mixed in this account. The available evidence is not enough to determine which source funded a specific purchase.';
const NEEDS_REVIEW_NOTE =
  'An outgoing transfer not yet marked as an internal transfer or not internal. For now it is not counted as Spending.';

const SPECIAL_TARGETS: {
  nodeId: string;
  kind: FlowNodeKind;
  label: string;
  linkKind: FlowLinkKind;
}[] = [
  {
    nodeId: 'target:untracked',
    kind: 'untracked',
    label: 'Untracked funds',
    linkKind: 'untracked',
  },
  {
    nodeId: 'target:withdrawal',
    kind: 'withdrawal',
    label: 'Cash withdrawals',
    linkKind: 'withdrawal',
  },
  {
    nodeId: 'target:card-principal',
    kind: 'card-principal',
    label: 'Card principal repayment',
    linkKind: 'principal-repayment',
  },
  {
    nodeId: 'target:interest-fee',
    kind: 'interest-fee',
    label: 'Interest & fees',
    linkKind: 'interest-fee',
  },
  {
    nodeId: 'target:needs-review',
    kind: 'needs-review',
    label: 'Needs review',
    linkKind: 'needs-review',
  },
];

interface IndexedStatement {
  report: AnalysisReport;
  statement: Statement;
}

interface ReportIndex {
  cardAccountKeys: Set<string>;
  statementsByAccount: Map<string, IndexedStatement[]>;
}

function buildReportIndex(reports: readonly AnalysisReport[]): ReportIndex {
  const cardAccountKeys = new Set<string>();
  const statementsByAccount = new Map<string, IndexedStatement[]>();
  for (const report of reports) {
    for (const statement of report.result.statements) {
      if (statement.kind === 'estimate') continue;
      const key = statementAccountKey(statement);
      if (statementIsCard(statement)) cardAccountKeys.add(key);
      const list = statementsByAccount.get(key) ?? [];
      list.push({ report, statement });
      statementsByAccount.set(key, list);
    }
  }
  return { cardAccountKeys, statementsByAccount };
}

function accountNodeId(accountKey: string): string {
  return `account:${accountKey}`;
}

function makeTransaction(
  event: CanonicalEvent,
  direction: FlowTransactionVM['direction'],
  kindLabel: string | undefined,
  accountLabel: string | undefined,
): FlowTransactionVM {
  return {
    id: event.id,
    date: event.date,
    ...(event.row.time ? { time: event.row.time } : {}),
    description: event.description || 'Transaction',
    amountMinor: absMinor(event),
    currency: event.amount.currency,
    direction,
    ...(kindLabel ? { kindLabel } : {}),
    ...(accountLabel ? { accountLabel } : {}),
    evidence: event.evidence,
  };
}

interface AccountInfo {
  accountKey: string;
  provider: string;
  label: string;
  isCard: boolean;
  isWallet: boolean;
  funding: CanonicalEvent[];
  hasOpeningBalance: boolean;
  mixedFunding: boolean;
}

interface InternalBucket {
  fromNodeId: string;
  toNodeId: string;
  amountMinor: bigint;
  transactions: FlowTransactionVM[];
}

/**
 * Peta aliran dana: simpul tiga kolom (sumber luar, rekening/dompet, tujuan),
 * jalur berpindah dana dengan bukti sumber, dan ketidakpastian Dana bercampur.
 * Angka dari laporan gagal validasi ditahan dari seluruh jalur dan metrik.
 */
export function analyzeFlow(input: FlowAnalysisInput): FlowMapVM {
  const { events, rules, ownership, reports, month, currency, project } = input;
  const reportIndex = buildReportIndex(reports);
  const mismatchKeys = mismatchedReportKeys(reports);
  const verifiedEvents = events.filter((event) => !isEventMismatched(event, mismatchKeys));
  const repaymentIds = cardRepaymentEventIds(verifiedEvents);
  const eventById = new Map(verifiedEvents.map((event) => [event.id, event]));
  const monthEvents = verifiedEvents.filter(
    (event) => event.amount.currency === currency && event.date.slice(0, 7) === month,
  );
  const monthById = new Map(monthEvents.map((event) => [event.id, event]));

  const accounts = new Map<string, AccountInfo>();
  const ensureAccount = (event: CanonicalEvent): AccountInfo => {
    const existing = accounts.get(event.accountKey);
    if (existing) return existing;
    const created: AccountInfo = {
      accountKey: event.accountKey,
      provider: event.provider,
      label: fallbackAccountLabel(event),
      isCard: eventIsCard(event, reportIndex.cardAccountKeys),
      isWallet: eventIsWallet(event),
      funding: [],
      hasOpeningBalance: false,
      mixedFunding: false,
    };
    accounts.set(event.accountKey, created);
    return created;
  };

  for (const event of monthEvents) ensureAccount(event);
  const labelMap = disambiguateAccountLabels(
    [...accounts.values()].map((account) => ({
      accountKey: account.accountKey,
      label: account.label,
      provider: account.provider,
    })),
  );
  for (const account of accounts.values()) {
    account.label = labelMap.get(account.accountKey) ?? account.label;
    const statements = reportIndex.statementsByAccount.get(account.accountKey) ?? [];
    account.hasOpeningBalance =
      !account.isCard &&
      statements.some(
        (item) =>
          !mismatchKeys.has(item.report.key) &&
          item.statement.currency === currency &&
          !statementIsCard(item.statement) &&
          statementCoversMonth(item.statement, month) &&
          item.statement.openingBalance !== undefined &&
          item.statement.openingBalance.minor > 0,
      );
  }

  const roleById = new Map<string, AnalysisRole>();
  for (const event of monthEvents) {
    roleById.set(
      event.id,
      resolveAnalysisRole(event, ownership.classifications[event.id], rules, repaymentIds),
    );
  }

  // Sumber dana masuk per rekening untuk Dana bercampur.
  for (const event of monthEvents) {
    const role = roleById.get(event.id);
    if (role === 'income' || role === 'interest-received') {
      ensureAccount(event).funding.push(event);
    } else if (role === 'internal-transfer' && event.kind === 'credit') {
      ensureAccount(event).funding.push(event);
    }
  }
  for (const account of accounts.values()) {
    account.mixedFunding = account.funding.length + (account.hasOpeningBalance ? 1 : 0) > 1;
    account.funding.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  const expenseBuckets = new Map<
    string,
    { fromNodeId: string; toNodeId: string; categoryId: string; events: CanonicalEvent[] }
  >();
  const feeBuckets = new Map<string, CanonicalEvent[]>();
  const incomeBuckets = new Map<string, CanonicalEvent[]>();
  const interestReceivedBuckets = new Map<string, CanonicalEvent[]>();
  const untrackedBuckets = new Map<string, CanonicalEvent[]>();
  const withdrawalBuckets = new Map<string, CanonicalEvent[]>();
  const reviewBuckets = new Map<string, CanonicalEvent[]>();

  for (const event of monthEvents) {
    const role = roleById.get(event.id);
    const fromNodeId = accountNodeId(event.accountKey);
    if (role === 'expense-shopping') {
      if (!projectMatches(event, rules, project)) continue;
      const resolved = resolveCategory(event, rules);
      const id = `expense:${event.accountKey}->${resolved.categoryId}`;
      const bucket = expenseBuckets.get(id) ?? {
        fromNodeId,
        toNodeId: `category:${resolved.categoryId}`,
        categoryId: resolved.categoryId,
        events: [],
      };
      bucket.events.push(event);
      expenseBuckets.set(id, bucket);
    } else if (role === 'fee' || role === 'interest-paid' || role === 'tax') {
      // Tujuan khusus disembunyikan selama filter Penanda proyek aktif (UX §2.4).
      if (project !== 'semua') continue;
      const list = feeBuckets.get(event.accountKey) ?? [];
      list.push(event);
      feeBuckets.set(event.accountKey, list);
    } else if (role === 'income') {
      const list = incomeBuckets.get(event.accountKey) ?? [];
      list.push(event);
      incomeBuckets.set(event.accountKey, list);
    } else if (role === 'interest-received') {
      const list = interestReceivedBuckets.get(event.accountKey) ?? [];
      list.push(event);
      interestReceivedBuckets.set(event.accountKey, list);
    } else if (role === 'untracked') {
      if (project !== 'semua') continue;
      const list = untrackedBuckets.get(event.accountKey) ?? [];
      list.push(event);
      untrackedBuckets.set(event.accountKey, list);
    } else if (role === 'withdrawal') {
      if (project !== 'semua') continue;
      const list = withdrawalBuckets.get(event.accountKey) ?? [];
      list.push(event);
      withdrawalBuckets.set(event.accountKey, list);
    } else if (role === 'needs-review') {
      if (project !== 'semua') continue;
      const list = reviewBuckets.get(event.accountKey) ?? [];
      list.push(event);
      reviewBuckets.set(event.accountKey, list);
    }
  }

  // Transfer internal: satu jalur per pasangan asal-tujuan, nominal digabung.
  const internalBuckets = new Map<string, InternalBucket>();
  const addInternalTransaction = (
    fromAccountKey: string,
    toAccountKey: string,
    transaction: FlowTransactionVM,
    amountMinor: bigint,
  ): void => {
    const fromNodeId = accountNodeId(fromAccountKey);
    const toNodeId = accountNodeId(toAccountKey);
    const key = `${fromNodeId}->${toNodeId}`;
    const bucket = internalBuckets.get(key) ?? {
      fromNodeId,
      toNodeId,
      amountMinor: 0n,
      transactions: [],
    };
    bucket.transactions.push(transaction);
    bucket.amountMinor += amountMinor;
    internalBuckets.set(key, bucket);
  };

  const pairedDebitIds = new Set<string>();
  for (const pair of ownership.pairs) {
    const debit = eventById.get(pair.debitId);
    const credit = eventById.get(pair.creditId);
    if (!debit || !credit) continue;
    if (debit.amount.currency !== currency || credit.amount.currency !== currency) continue;
    if (!monthById.has(debit.id) && !monthById.has(credit.id)) continue;
    pairedDebitIds.add(debit.id);
    const fromAccount = ensureAccount(debit);
    const toAccount = ensureAccount(credit);
    if (debit.accountKey === credit.accountKey) continue;
    const amountMinor = absMinor(debit);
    addInternalTransaction(
      debit.accountKey,
      credit.accountKey,
      {
        id: `${debit.id}::${credit.id}`,
        date: debit.date,
        ...(debit.row.time ? { time: debit.row.time } : {}),
        description: debit.description || credit.description || 'Internal transfer',
        amountMinor,
        currency,
        direction: 'neutral',
        kindLabel: 'Internal transfer',
        accountLabel: fromAccount.label,
        counterpartAccountLabel: toAccount.label,
        evidence: debit.evidence,
        evidenceIncoming: credit.evidence,
      },
      amountMinor,
    );
  }

  for (const event of monthEvents) {
    if (roleById.get(event.id) !== 'internal-transfer') continue;
    if (event.kind !== 'debit' || pairedDebitIds.has(event.id)) continue;
    const candidate = ownership.transfers.find((item) => item.id === event.id);
    const destinationKey = candidate?.destinationKey ?? `unresolved:${event.id}`;
    const destinationLabel = candidate?.destinationLabel ?? 'Destination account';
    const syntheticKey = `dest::${destinationKey}`;
    const fromAccount = ensureAccount(event);
    if (!accounts.has(syntheticKey)) {
      accounts.set(syntheticKey, {
        accountKey: syntheticKey,
        provider: '',
        label: destinationLabel,
        isCard: false,
        isWallet: false,
        funding: [],
        hasOpeningBalance: false,
        mixedFunding: false,
      });
    }
    const amountMinor = absMinor(event);
    addInternalTransaction(
      event.accountKey,
      syntheticKey,
      {
        id: event.id,
        date: event.date,
        ...(event.row.time ? { time: event.row.time } : {}),
        description: event.description || 'Internal transfer',
        amountMinor,
        currency,
        direction: 'neutral',
        kindLabel: 'Internal transfer',
        accountLabel: fromAccount.label,
        counterpartAccountLabel: destinationLabel,
        evidence: event.evidence,
      },
      amountMinor,
    );
  }

  // Pelunasan pokok kartu: pasangkan sisi debit bank dan sisi kredit kartu agar dihitung sekali.
  const repaymentDebits = monthEvents
    .filter((event) => roleById.get(event.id) === 'principal-repayment' && event.kind === 'debit')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const repaymentCredits = monthEvents
    .filter((event) => roleById.get(event.id) === 'principal-repayment' && event.kind === 'credit')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const legs = matchCardRepaymentLegs(verifiedEvents, repaymentIds, currency);
  const debitToCredit = new Map<string, string>();
  for (const [creditId, debitId] of legs.creditToDebit) debitToCredit.set(debitId, creditId);
  const usedCredits = new Set<string>();
  const principalTransactionsByAccount = new Map<string, FlowTransactionVM[]>();
  const addPrincipalPayment = (debit?: CanonicalEvent, credit?: CanonicalEvent): void => {
    const source = debit ?? credit;
    if (!source) return;
    const sourceAccount = accounts.get(source.accountKey);
    if (!sourceAccount) return;
    const creditAccount = credit ? accounts.get(credit.accountKey) : undefined;
    const transaction: FlowTransactionVM = {
      id: debit?.id ?? credit?.id ?? source.id,
      date: source.date,
      ...(source.row.time ? { time: source.row.time } : {}),
      description: source.description || 'Credit card repayment',
      amountMinor: absMinor(source),
      currency,
      direction: 'out',
      kindLabel: 'Card principal repayment',
      accountLabel: sourceAccount.label,
      ...(creditAccount ? { counterpartAccountLabel: creditAccount.label } : {}),
      evidence: (debit ?? credit)?.evidence ?? [],
      ...(credit ? { evidenceIncoming: credit.evidence } : {}),
    };
    const list = principalTransactionsByAccount.get(source.accountKey) ?? [];
    list.push(transaction);
    principalTransactionsByAccount.set(source.accountKey, list);
  };
  // Tujuan khusus disembunyikan selama filter Penanda proyek aktif (UX §2.4).
  if (project === 'semua') {
    for (const debit of repaymentDebits) {
      const creditId = debitToCredit.get(debit.id);
      const credit = creditId ? eventById.get(creditId) : undefined;
      if (credit) usedCredits.add(credit.id);
      addPrincipalPayment(debit, credit);
    }
    for (const credit of repaymentCredits) {
      if (!usedCredits.has(credit.id)) addPrincipalPayment(undefined, credit);
    }
  }

  interface RawLink {
    id: string;
    kind: FlowLinkKind;
    kindLabel?: string;
    fromNodeId: string;
    toNodeId: string;
    amountMinor: bigint;
    transactions: FlowTransactionVM[];
  }

  const rawLinks: RawLink[] = [];

  const lookupLabel = (nodeId: string): string =>
    nodeId.startsWith('account:')
      ? (accounts.get(nodeId.slice('account:'.length))?.label ?? 'Account')
      : nodeId;

  for (const [accountKey, list] of incomeBuckets) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    rawLinks.push({
      id: `income:${accountKey}`,
      kind: 'income',
      fromNodeId: 'external:income',
      toNodeId: accountNodeId(accountKey),
      amountMinor: list.reduce((sum, event) => sum + absMinor(event), 0n),
      transactions: list.map((event) => makeTransaction(event, 'in', 'Income', account.label)),
    });
  }

  for (const [accountKey, list] of interestReceivedBuckets) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    rawLinks.push({
      id: `interest-received:${accountKey}`,
      kind: 'interest-fee',
      kindLabel: 'Interest received',
      fromNodeId: 'external:interest',
      toNodeId: accountNodeId(accountKey),
      amountMinor: list.reduce((sum, event) => sum + absMinor(event), 0n),
      transactions: list.map((event) =>
        makeTransaction(event, 'in', 'Interest received', account.label),
      ),
    });
  }

  for (const bucket of internalBuckets.values()) {
    rawLinks.push({
      id: `internal:${bucket.fromNodeId}->${bucket.toNodeId}`,
      kind: 'internal-transfer',
      fromNodeId: bucket.fromNodeId,
      toNodeId: bucket.toNodeId,
      amountMinor: bucket.amountMinor,
      transactions: bucket.transactions,
    });
  }

  for (const [id, bucket] of expenseBuckets) {
    const label = lookupLabel(bucket.fromNodeId);
    rawLinks.push({
      id,
      kind: 'expense',
      fromNodeId: bucket.fromNodeId,
      toNodeId: bucket.toNodeId,
      amountMinor: bucket.events.reduce((sum, event) => sum + absMinor(event), 0n),
      transactions: bucket.events.map((event) => makeTransaction(event, 'out', 'Spending', label)),
    });
  }

  for (const [accountKey, list] of feeBuckets) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    rawLinks.push({
      id: `interest-fee:${accountKey}`,
      kind: 'interest-fee',
      fromNodeId: accountNodeId(accountKey),
      toNodeId: 'target:interest-fee',
      amountMinor: list.reduce((sum, event) => sum + absMinor(event), 0n),
      transactions: list.map((event) =>
        makeTransaction(event, 'out', 'Interest & fees', account.label),
      ),
    });
  }

  for (const [accountKey, list] of untrackedBuckets) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    rawLinks.push({
      id: `untracked:${accountKey}`,
      kind: 'untracked',
      fromNodeId: accountNodeId(accountKey),
      toNodeId: 'target:untracked',
      amountMinor: list.reduce((sum, event) => sum + absMinor(event), 0n),
      transactions: list.map((event) =>
        makeTransaction(event, 'out', 'Untracked funds', account.label),
      ),
    });
  }

  for (const [accountKey, list] of withdrawalBuckets) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    rawLinks.push({
      id: `withdrawal:${accountKey}`,
      kind: 'withdrawal',
      fromNodeId: accountNodeId(accountKey),
      toNodeId: 'target:withdrawal',
      amountMinor: list.reduce((sum, event) => sum + absMinor(event), 0n),
      transactions: list.map((event) =>
        makeTransaction(event, 'out', 'Cash withdrawal', account.label),
      ),
    });
  }

  for (const [accountKey, list] of reviewBuckets) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    rawLinks.push({
      id: `needs-review:${accountKey}`,
      kind: 'needs-review',
      fromNodeId: accountNodeId(accountKey),
      toNodeId: 'target:needs-review',
      amountMinor: list.reduce((sum, event) => sum + absMinor(event), 0n),
      transactions: list.map((event) =>
        makeTransaction(event, 'out', 'Needs review', account.label),
      ),
    });
  }

  for (const [accountKey, list] of principalTransactionsByAccount) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    rawLinks.push({
      id: `principal:${accountKey}`,
      kind: 'principal-repayment',
      fromNodeId: accountNodeId(accountKey),
      toNodeId: 'target:card-principal',
      amountMinor: list.reduce((sum, transaction) => sum + transaction.amountMinor, 0n),
      transactions: list,
    });
  }

  const fundingKindLabel = (event: CanonicalEvent): string => {
    const role = roleById.get(event.id);
    if (role === 'income') return 'Income';
    if (role === 'interest-received') return 'Interest received';
    return 'Top-up / transfer in';
  };

  const fundingContextFor = (account: AccountInfo): FlowFundingContext[] =>
    account.funding.map((event) => ({
      eventId: event.id,
      date: event.date,
      label: event.description || 'Funds in',
      amountMinor: absMinor(event),
      kindLabel: fundingKindLabel(event),
    }));

  const fundingSummaryFor = (account: AccountInfo): string | undefined => {
    if (!account.mixedFunding) return undefined;
    const counts = { internal: 0, income: 0, interest: 0 };
    for (const event of account.funding) {
      const role = roleById.get(event.id);
      if (role === 'income') counts.income += 1;
      else if (role === 'interest-received') counts.interest += 1;
      else counts.internal += 1;
    }
    const parts: string[] = [];
    if (counts.internal > 0)
      parts.push(
        `${counts.internal} incoming ${counts.internal === 1 ? 'transfer/top-up' : 'transfers/top-ups'}`,
      );
    if (counts.income > 0) parts.push(`${counts.income} Income`);
    if (counts.interest > 0) parts.push(`${counts.interest} Interest received`);
    if (account.hasOpeningBalance) parts.push('opening balance');
    return `Context: ${parts.join(', ')} this month.`;
  };

  const links: FlowLinkVM[] = rawLinks
    .filter((raw) => raw.amountMinor > 0n && raw.transactions.length > 0)
    .map((raw) => {
      const fromAccount = raw.fromNodeId.startsWith('account:')
        ? accounts.get(raw.fromNodeId.slice('account:'.length))
        : undefined;
      // Hanya jalur keluar dari simpul asal yang bercampur yang mewarisi Dana bercampur.
      const mixedFunding = Boolean(fromAccount?.mixedFunding);
      const isNeedsReview = raw.kind === 'needs-review';
      const uncertaintyNote =
        mixedFunding && isNeedsReview
          ? `${MIXED_FUNDING_NOTE} ${NEEDS_REVIEW_NOTE}`
          : mixedFunding
            ? MIXED_FUNDING_NOTE
            : isNeedsReview
              ? NEEDS_REVIEW_NOTE
              : undefined;
      const dates = raw.transactions.map((transaction) => transaction.date).sort();
      const fundingContext =
        fromAccount?.mixedFunding && fromAccount.funding.length > 0
          ? fundingContextFor(fromAccount)
          : undefined;
      const fundingSummary = fromAccount?.mixedFunding ? fundingSummaryFor(fromAccount) : undefined;
      const kindLabel = raw.kindLabel ?? KIND_LABELS[raw.kind];
      return {
        id: raw.id,
        kind: raw.kind,
        kindLabel,
        fromNodeId: raw.fromNodeId,
        toNodeId: raw.toNodeId,
        amountMinor: raw.amountMinor,
        currency,
        transactionCount: raw.transactions.length,
        mixedFunding,
        ...(dates[0] ? { periodStart: dates[0] } : {}),
        ...(dates[dates.length - 1] ? { periodEnd: dates[dates.length - 1] } : {}),
        roleNote: ROLE_NOTES[raw.kind],
        ...(uncertaintyNote ? { uncertaintyNote } : {}),
        ...(fundingContext ? { fundingContext } : {}),
        ...(fundingSummary ? { fundingSummary } : {}),
        transactions: raw.transactions,
      };
    })
    .sort(
      (a, b) =>
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.fromNodeId.localeCompare(b.fromNodeId) ||
        a.toNodeId.localeCompare(b.toNodeId) ||
        a.id.localeCompare(b.id),
    );

  const nodes: FlowNodeVM[] = [];

  const incomeTotal = links
    .filter((link) => link.kind === 'income')
    .reduce((sum, link) => sum + link.amountMinor, 0n);
  if (incomeTotal > 0n) {
    nodes.push({
      id: 'external:income',
      kind: 'external-in',
      label: 'Income',
      column: 0,
      amountMinor: incomeTotal,
      currency,
      mixedFunding: false,
      order: 0,
    });
  }
  const interestReceivedTotal = links
    .filter((link) => link.fromNodeId === 'external:interest')
    .reduce((sum, link) => sum + link.amountMinor, 0n);
  if (interestReceivedTotal > 0n) {
    nodes.push({
      id: 'external:interest',
      kind: 'external-in',
      label: 'Interest received',
      column: 0,
      amountMinor: interestReceivedTotal,
      currency,
      mixedFunding: false,
      order: nodes.length,
    });
  }

  const usedAccountKeys = new Set<string>();
  for (const link of links) {
    if (link.fromNodeId.startsWith('account:')) {
      usedAccountKeys.add(link.fromNodeId.slice('account:'.length));
    }
    if (link.toNodeId.startsWith('account:')) {
      usedAccountKeys.add(link.toNodeId.slice('account:'.length));
    }
  }
  const accountNodes: FlowNodeVM[] = [];
  for (const accountKey of usedAccountKeys) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    let inflow = 0n;
    let outflow = 0n;
    for (const link of links) {
      if (link.fromNodeId === accountNodeId(accountKey)) outflow += link.amountMinor;
      if (link.toNodeId === accountNodeId(accountKey)) inflow += link.amountMinor;
    }
    if (inflow + outflow <= 0n) continue;
    accountNodes.push({
      id: accountNodeId(accountKey),
      kind: 'account',
      label: account.label,
      sublabel: `+${formatMinor(inflow, currency)} · -${formatMinor(outflow, currency)}`,
      column: 1,
      amountMinor: inflow + outflow,
      currency,
      mixedFunding: account.mixedFunding,
      order: 0,
      provider: account.provider,
    });
  }
  const accountInfo = (nodeId: string): AccountInfo | undefined =>
    accounts.get(nodeId.slice('account:'.length));
  accountNodes.sort((a, b) => {
    const rank = (node: FlowNodeVM): number => {
      const info = accountInfo(node.id);
      return info?.isCard ? 2 : info?.isWallet ? 1 : 0;
    };
    const outflowOf = (node: FlowNodeVM): bigint =>
      links
        .filter((link) => link.fromNodeId === node.id)
        .reduce((sum, link) => sum + link.amountMinor, 0n);
    const diff = outflowOf(b) - outflowOf(a);
    return (
      rank(a) - rank(b) ||
      (diff > 0n ? 1 : diff < 0n ? -1 : 0) ||
      a.label.localeCompare(b.label, 'id') ||
      a.id.localeCompare(b.id)
    );
  });
  accountNodes.forEach((node, index) => {
    node.order = index;
    nodes.push(node);
  });

  const builtInOrder = new Map(BUILT_IN_CATEGORIES.map((category, index) => [category.id, index]));
  const categoryTotals = new Map<string, bigint>();
  for (const link of links) {
    if (!link.toNodeId.startsWith('category:')) continue;
    categoryTotals.set(link.toNodeId, (categoryTotals.get(link.toNodeId) ?? 0n) + link.amountMinor);
  }
  const categoryNodes: FlowNodeVM[] = [...categoryTotals.entries()]
    .filter(([, amount]) => amount > 0n)
    .map(([nodeId, amountMinor]) => {
      const categoryId = nodeId.slice('category:'.length);
      return {
        id: nodeId,
        kind: 'category' as const,
        label: CATEGORY_LABELS[categoryId] ?? 'Other',
        column: 2 as const,
        amountMinor,
        currency,
        mixedFunding: false,
        order: 0,
      };
    })
    .sort(
      (a, b) =>
        (b.amountMinor > a.amountMinor ? 1 : b.amountMinor < a.amountMinor ? -1 : 0) ||
        (builtInOrder.get(a.id.slice('category:'.length)) ?? 99) -
          (builtInOrder.get(b.id.slice('category:'.length)) ?? 99) ||
        a.id.localeCompare(b.id),
    );
  categoryNodes.forEach((node, index) => {
    node.order = index;
    nodes.push(node);
  });

  let specialOrder = categoryNodes.length;
  for (const target of SPECIAL_TARGETS) {
    const total = links
      .filter((link) => link.toNodeId === target.nodeId && link.kind === target.linkKind)
      .reduce((sum, link) => sum + link.amountMinor, 0n);
    if (total <= 0n) continue;
    nodes.push({
      id: target.nodeId,
      kind: target.kind,
      label: target.label,
      column: 2,
      amountMinor: total,
      currency,
      mixedFunding: false,
      order: specialOrder,
    });
    specialOrder += 1;
  }

  const sortedNodes = nodes.sort(
    (a, b) => a.column - b.column || a.order - b.order || a.id.localeCompare(b.id),
  );

  // Metrik Pengeluaran memakai aturan yang sama persis dengan Ringkasan bulanan,
  // termasuk biaya/bunga/pajak bertag saat filter Penanda proyek aktif.
  let expenseMinor = 0n;
  for (const event of monthEvents) {
    const role = roleById.get(event.id);
    if (!role || !EXPENSE_ANALYSIS_ROLES.has(role)) continue;
    if (!projectMatches(event, rules, project)) continue;
    expenseMinor += absMinor(event);
  }
  const internalTransferMinor = links
    .filter((link) => link.kind === 'internal-transfer')
    .reduce((sum, link) => sum + link.amountMinor, 0n);
  const mixedFundingAccountCount = sortedNodes.filter(
    (node) => node.kind === 'account' && node.mixedFunding,
  ).length;

  return {
    month,
    currency,
    project,
    nodes: sortedNodes,
    links,
    metrics: {
      expenseMinor,
      internalTransferMinor,
      mixedFundingAccountCount,
    },
    mixedFundingNote: MIXED_FUNDING_NOTE,
    hasFlows: links.length > 0,
  };
}
