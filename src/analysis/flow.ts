import { BUILT_IN_CATEGORIES, categoryName, resolveCategory } from './categories';
import type { AnalysisReport, CanonicalEvent, EvidenceRef } from './events';
import type { OwnershipAnalysis } from './ownership';
import { formatMinor, type Statement } from '../model';
import type { Rules } from '../store';

type FlowNodeKind =
  | 'external-in'
  | 'account'
  | 'category'
  | 'untracked'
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

type FlowRole =
  | 'expense'
  | 'fee'
  | 'income'
  | 'interest-received'
  | 'internal-transfer'
  | 'untracked'
  | 'needs-review'
  | 'principal-repayment';

const ROLE_NOTES: Record<FlowLinkKind, string> = {
  income: 'Jalur ini menunjukkan pemasukan dari luar rekening dan dompet milik sendiri.',
  expense:
    'Jalur ini menunjukkan belanja dari rekening/dompet ini ke tujuan tersebut. Nominal dihitung sekali dalam Pengeluaran.',
  'internal-transfer':
    'Jalur Transfer internal menunjukkan uang yang berpindah antar rekening atau dompet sendiri. Nominal transfer tidak menambah Pengeluaran gabungan.',
  'principal-repayment':
    'Pembayaran pokok kartu kredit. Mengurangi kas dan utang, bukan Pengeluaran.',
  'interest-fee':
    'Bunga atau biaya bulan ini. Yang keluar sudah termasuk Pengeluaran; bunga diterima menambah kas.',
  untracked:
    'Dana ditarik tunai atau dipindahkan ke dompet sendiri. Rincian pemakaiannya belum tersedia, jadi dana ini belum dihitung sebagai Pengeluaran.',
  'needs-review':
    'Transfer keluar yang belum ditandai sebagai Transfer internal atau bukan. Untuk sementara tidak dihitung sebagai Pengeluaran.',
};

const KIND_LABELS: Record<FlowLinkKind, string> = {
  income: 'Pemasukan',
  expense: 'Pengeluaran',
  'internal-transfer': 'Transfer internal',
  'principal-repayment': 'Pelunasan pokok kartu',
  'interest-fee': 'Bunga & biaya',
  untracked: 'Dana belum terlacak',
  'needs-review': 'Perlu ditinjau',
};

const KIND_ORDER: Record<FlowLinkKind, number> = {
  income: 0,
  'internal-transfer': 1,
  expense: 2,
  'interest-fee': 3,
  untracked: 4,
  'needs-review': 5,
  'principal-repayment': 6,
};

const MIXED_FUNDING_NOTE =
  'Dana dari beberapa sumber bercampur di rekening ini. Bukti yang tersedia belum cukup untuk menentukan asal dana pembelian tertentu.';
const NEEDS_REVIEW_NOTE =
  'Transfer keluar yang belum ditandai sebagai Transfer internal atau bukan. Untuk sementara tidak dihitung sebagai Pengeluaran.';

const FEE_LIKE_WORD = /\b(?:BIAYA\s+ADMIN|BIAYA\s+ADMINISTRASI|ADMINISTRASI|DENDA|MATERAI)\b/i;
const CARD_VARIANT_WORD = /tagihan|billing|kartu[- ]kredit|credit[- ]card/i;
const WALLET_WORD = /gopay|gojek|dompet|jago|ovo|dana|shopeepay/i;

const SPECIAL_TARGETS: {
  nodeId: string;
  kind: FlowNodeKind;
  label: string;
  linkKind: FlowLinkKind;
}[] = [
  {
    nodeId: 'target:untracked',
    kind: 'untracked',
    label: 'Dana belum terlacak',
    linkKind: 'untracked',
  },
  {
    nodeId: 'target:card-principal',
    kind: 'card-principal',
    label: 'Pelunasan pokok kartu',
    linkKind: 'principal-repayment',
  },
  {
    nodeId: 'target:interest-fee',
    kind: 'interest-fee',
    label: 'Bunga & biaya',
    linkKind: 'interest-fee',
  },
  {
    nodeId: 'target:needs-review',
    kind: 'needs-review',
    label: 'Perlu ditinjau',
    linkKind: 'needs-review',
  },
];

function absMinor(value: { amount: { minor: number } }): bigint {
  const minor = BigInt(value.amount.minor);
  return minor < 0n ? -minor : minor;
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

function statementCoversMonth(statement: Statement, month: string): boolean {
  if (statement.period?.months?.includes(month)) return true;
  const start = statement.period?.startDate;
  const end = statement.period?.endDate;
  if (start && end) return start.slice(0, 7) <= month && end.slice(0, 7) >= month;
  if (start) return start.slice(0, 7) <= month;
  if (end) return end.slice(0, 7) >= month;
  return statement.rows.some((row) => row.date.startsWith(month));
}

interface ReportIndex {
  cardAccountKeys: Set<string>;
  statementsByAccount: Map<string, Statement[]>;
}

function buildReportIndex(reports: readonly AnalysisReport[]): ReportIndex {
  const cardAccountKeys = new Set<string>();
  const statementsByAccount = new Map<string, Statement[]>();
  for (const report of reports) {
    for (const statement of report.result.statements) {
      if (statement.kind === 'estimate') continue;
      const key = statementAccountKey(statement);
      if (statementIsCard(statement)) cardAccountKeys.add(key);
      const list = statementsByAccount.get(key) ?? [];
      list.push(statement);
      statementsByAccount.set(key, list);
    }
  }
  return { cardAccountKeys, statementsByAccount };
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
): FlowRole {
  if (event.entryType === 'repayment') return 'principal-repayment';
  if (ownershipClass === 'internal-transfer') return 'internal-transfer';
  if (ownershipClass === 'untracked') return 'untracked';
  if (ownershipClass === 'needs-review') return 'needs-review';
  if (ownershipClass === 'income') {
    return event.entryType === 'interest' ? 'interest-received' : 'income';
  }
  if (event.entryType === 'fee' || event.entryType === 'interest' || event.entryType === 'tax') {
    return 'fee';
  }
  const resolved = resolveCategory(event, rules);
  if (resolved.categoryId === 'biaya-administrasi' || FEE_LIKE_WORD.test(event.description)) {
    return 'fee';
  }
  return 'expense';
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
    description: event.description || 'Transaksi',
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
 */
export function analyzeFlow(input: FlowAnalysisInput): FlowMapVM {
  const { events, rules, ownership, reports, month, currency, project } = input;
  const reportIndex = buildReportIndex(reports);
  const eventById = new Map(events.map((event) => [event.id, event]));
  const monthEvents = events.filter(
    (event) => event.amount.currency === currency && event.date.slice(0, 7) === month,
  );
  const monthById = new Map(monthEvents.map((event) => [event.id, event]));

  const accounts = new Map<string, AccountInfo>();
  const ensureAccount = (event: CanonicalEvent): AccountInfo => {
    const existing = accounts.get(event.accountKey);
    if (existing) return existing;
    const isCard =
      reportIndex.cardAccountKeys.has(event.accountKey) ||
      CARD_VARIANT_WORD.test(event.variant) ||
      (/kartu/i.test(event.provider) && /kartu/i.test(event.account ?? ''));
    const created: AccountInfo = {
      accountKey: event.accountKey,
      provider: event.provider,
      label: fallbackAccountLabel(event),
      isCard,
      isWallet: WALLET_WORD.test(event.provider) || WALLET_WORD.test(event.variant),
      funding: [],
      hasOpeningBalance: false,
      mixedFunding: false,
    };
    accounts.set(event.accountKey, created);
    return created;
  };

  for (const event of monthEvents) ensureAccount(event);
  for (const account of accounts.values()) {
    const statements = reportIndex.statementsByAccount.get(account.accountKey) ?? [];
    account.hasOpeningBalance =
      !account.isCard &&
      statements.some(
        (statement) =>
          statement.currency === currency &&
          !statementIsCard(statement) &&
          statementCoversMonth(statement, month) &&
          statement.openingBalance !== undefined &&
          statement.openingBalance.minor > 0,
      );
  }

  const roleById = new Map<string, FlowRole>();
  for (const event of monthEvents) {
    roleById.set(event.id, roleFor(event, ownership.classifications[event.id], rules));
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
  const reviewBuckets = new Map<string, CanonicalEvent[]>();

  for (const event of monthEvents) {
    const role = roleById.get(event.id);
    const fromNodeId = accountNodeId(event.accountKey);
    if (role === 'expense') {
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
    } else if (role === 'fee') {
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
        description: debit.description || credit.description || 'Transfer internal',
        amountMinor,
        currency,
        direction: 'neutral',
        kindLabel: 'Transfer internal',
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
    const destinationLabel = candidate?.destinationLabel ?? 'Rekening tujuan';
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
        description: event.description || 'Transfer internal',
        amountMinor,
        currency,
        direction: 'neutral',
        kindLabel: 'Transfer internal',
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
      description: source.description || 'Pelunasan kartu kredit',
      amountMinor: absMinor(source),
      currency,
      direction: 'out',
      kindLabel: 'Pelunasan pokok kartu',
      accountLabel: sourceAccount.label,
      ...(creditAccount ? { counterpartAccountLabel: creditAccount.label } : {}),
      evidence: (debit ?? credit)?.evidence ?? [],
      ...(credit ? { evidenceIncoming: credit.evidence } : {}),
    };
    const list = principalTransactionsByAccount.get(source.accountKey) ?? [];
    list.push(transaction);
    principalTransactionsByAccount.set(source.accountKey, list);
  };
  if (project === 'semua') {
    for (const debit of repaymentDebits) {
      const match = repaymentCredits.find(
        (credit) =>
          !usedCredits.has(credit.id) &&
          absMinor(credit) === absMinor(debit) &&
          Math.abs(dayNumber(credit.date) - dayNumber(debit.date)) <= 3,
      );
      if (match) usedCredits.add(match.id);
      addPrincipalPayment(debit, match);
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
      ? (accounts.get(nodeId.slice('account:'.length))?.label ?? 'Rekening')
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
      transactions: list.map((event) => makeTransaction(event, 'in', 'Pemasukan', account.label)),
    });
  }

  for (const [accountKey, list] of interestReceivedBuckets) {
    const account = accounts.get(accountKey);
    if (!account) continue;
    rawLinks.push({
      id: `interest-received:${accountKey}`,
      kind: 'interest-fee',
      kindLabel: 'Bunga diterima',
      fromNodeId: 'external:interest',
      toNodeId: accountNodeId(accountKey),
      amountMinor: list.reduce((sum, event) => sum + absMinor(event), 0n),
      transactions: list.map((event) =>
        makeTransaction(event, 'in', 'Bunga diterima', account.label),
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
      transactions: bucket.events.map((event) =>
        makeTransaction(event, 'out', 'Pengeluaran', label),
      ),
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
        makeTransaction(event, 'out', 'Bunga & biaya', account.label),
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
        makeTransaction(event, 'out', 'Dana belum terlacak', account.label),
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
        makeTransaction(event, 'out', 'Perlu ditinjau', account.label),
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
    if (role === 'income') return 'Pemasukan';
    if (role === 'interest-received') return 'Bunga diterima';
    return 'Top-up / transfer masuk';
  };

  const fundingContextFor = (account: AccountInfo): FlowFundingContext[] =>
    account.funding.map((event) => ({
      eventId: event.id,
      date: event.date,
      label: event.description || 'Dana masuk',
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
    if (counts.internal > 0) parts.push(`${counts.internal} transfer/top-up masuk`);
    if (counts.income > 0) parts.push(`${counts.income} Pemasukan`);
    if (counts.interest > 0) parts.push(`${counts.interest} Bunga diterima`);
    if (account.hasOpeningBalance) parts.push('saldo awal');
    return `Konteks: ${parts.join(', ')} pada bulan ini.`;
  };

  const links: FlowLinkVM[] = rawLinks
    .filter((raw) => raw.amountMinor > 0n && raw.transactions.length > 0)
    .map((raw) => {
      const fromAccount = raw.fromNodeId.startsWith('account:')
        ? accounts.get(raw.fromNodeId.slice('account:'.length))
        : undefined;
      const toAccount = raw.toNodeId.startsWith('account:')
        ? accounts.get(raw.toNodeId.slice('account:'.length))
        : undefined;
      const mixedFunding = Boolean(fromAccount?.mixedFunding || toAccount?.mixedFunding);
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
      const withFunding =
        fromAccount &&
        (raw.kind === 'expense' ||
          raw.kind === 'untracked' ||
          raw.kind === 'needs-review' ||
          raw.kind === 'internal-transfer' ||
          raw.kind === 'principal-repayment');
      const fundingContext =
        withFunding && fromAccount.funding.length > 0 ? fundingContextFor(fromAccount) : undefined;
      const fundingSummary = withFunding ? fundingSummaryFor(fromAccount) : undefined;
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
      label: 'Pemasukan',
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
      label: 'Bunga diterima',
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
        label: categoryName(categoryId) ?? 'Lainnya',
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

  const expenseMinor =
    links
      .filter((link) => link.kind === 'expense')
      .reduce((sum, link) => sum + link.amountMinor, 0n) +
    links
      .filter((link) => link.kind === 'interest-fee' && link.toNodeId === 'target:interest-fee')
      .reduce((sum, link) => sum + link.amountMinor, 0n);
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
