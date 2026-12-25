import { bcaAccountLabel } from '../accountLabel';
import { resolveCategory } from './categories';
import type { AnalysisReport, CanonicalEvent } from './events';
import type { Statement } from '../model';
import type { Rules } from '../store';

/** Pola biaya/bunga yang dipakai bersama analisis dan tampilan. */
export const FEE_LIKE_WORD =
  /\b(?:BIAYA\s+ADMIN(?:ISTRASI)?|ADMIN\s+TRANSFER|ADMINISTRASI|DENDA|MATERAI|FEE)\b/i;
const CARD_VARIANT_WORD = /tagihan|billing|kartu[- ]kredit|credit[- ]card/i;
const WALLET_WORD = /gopay|gojek|dompet|jago|ovo|dana|shopeepay/i;
const INTEREST_WORD = /\b(?:BUNGA|INTEREST)\b/i;
const CARD_REPAYMENT_WORD =
  /\b(?:PEMBAYARAN|PELUNASAN|BAYAR|CICILAN|CICIL|PAYMENT)\b[\s\S]*\b(?:KARTU\s+KREDIT|CREDIT\s+CARD|JENIUS\s+CREDIT\s+CARD|CC)\b|\b(?:KARTU\s+KREDIT|CREDIT\s+CARD)\b[\s\S]*\b(?:PAYMENT|PEMBAYARAN|PELUNASAN|BILL)\b|\bCC\s+PAYMENT\b/i;

const VALIDATION_MISMATCH_CODES: ReadonlySet<string> = new Set([
  'balance-mismatch',
  'total-mismatch',
  'count-mismatch',
]);

export type AnalysisRole =
  | 'expense-shopping'
  | 'interest-paid'
  | 'fee'
  | 'tax'
  | 'interest-received'
  | 'income'
  | 'internal-transfer'
  | 'untracked'
  | 'withdrawal'
  | 'needs-review'
  | 'principal-repayment';

export const EXPENSE_ANALYSIS_ROLES: ReadonlySet<AnalysisRole> = new Set([
  'expense-shopping',
  'interest-paid',
  'fee',
  'tax',
]);

export function absMinor(event: Pick<CanonicalEvent, 'amount'>): bigint {
  const minor = BigInt(event.amount.minor);
  return minor < 0n ? -minor : minor;
}

export function dayNumber(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

export function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split('-').map(Number);
  if (!year || !monthNumber) return 31;
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

export function monthEnd(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
}

/** Bulan kalender sebelumnya dalam format YYYY-MM. */
export function previousMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  if (!year || !monthNumber) return month;
  const date = new Date(Date.UTC(year, monthNumber - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function statementAccountKey(statement: Statement): string {
  const provider = statement.provider.trim().toLowerCase();
  const account = (statement.account ?? statement.variant).trim().toLowerCase();
  return `${provider}::${account}::${statement.currency.toUpperCase()}::${statement.cardLast4 ?? ''}`;
}

export function statementIsCard(statement: Statement): boolean {
  if (statement.billing !== undefined || statement.cardLast4 !== undefined) return true;
  return CARD_VARIANT_WORD.test(statement.variant);
}

export function statementCoversMonth(statement: Statement, month: string): boolean {
  if (statement.period?.months?.includes(month)) return true;
  const start = statement.period?.startDate;
  const end = statement.period?.endDate;
  if (start && end) return start.slice(0, 7) <= month && end.slice(0, 7) >= month;
  if (start) return start.slice(0, 7) <= month;
  if (end) return end.slice(0, 7) >= month;
  return statement.rows.some((row) => row.date.startsWith(month));
}

/** Hari-hari dalam bulan yang dicakup satu pernyataan (1..jumlah hari). */
export function statementCoveredDays(statement: Statement, month: string): Set<number> {
  const total = daysInMonth(month);
  const days = new Set<number>();
  const start = statement.period?.startDate;
  const end = statement.period?.endDate;
  // Tagihan kartu tanpa period.endDate hanya membuktikan cakupan sampai tanggal
  // cetak tagihan, bukan seluruh hari dalam bulan tersebut.
  const statementDate = statement.billing?.statementDate;
  const billingCutoff =
    statementIsCard(statement) &&
    !end &&
    statementDate?.startsWith(month) === true &&
    Number.isInteger(Number(statementDate.slice(8, 10)))
      ? Math.min(total, Number(statementDate.slice(8, 10)))
      : undefined;
  if (start && end) {
    const startMonth = start.slice(0, 7);
    const endMonth = end.slice(0, 7);
    if (month < startMonth || month > endMonth) return days;
    const first = startMonth === month ? Number(start.slice(8, 10)) : 1;
    const last = endMonth === month ? Number(end.slice(8, 10)) : total;
    for (let day = Math.max(1, first); day <= Math.min(total, last); day += 1) days.add(day);
    return days;
  }
  if (start) {
    const startMonth = start.slice(0, 7);
    if (startMonth > month) return days;
    const first = startMonth === month ? Number(start.slice(8, 10)) : 1;
    const last = billingCutoff ?? total;
    for (let day = Math.max(1, first); day <= last; day += 1) days.add(day);
    return days;
  }
  if (end) {
    const endMonth = end.slice(0, 7);
    if (endMonth < month) return days;
    const last = endMonth === month ? Number(end.slice(8, 10)) : total;
    for (let day = 1; day <= Math.min(total, last); day += 1) days.add(day);
    return days;
  }
  if (
    statement.period?.months?.includes(month) ||
    statement.rows.some((row) => row.date.startsWith(month))
  ) {
    const last = billingCutoff ?? total;
    for (let day = 1; day <= last; day += 1) days.add(day);
  }
  return days;
}

/** True bila laporan punya salah satu peringatan validasi yang membuat angkanya belum terverifikasi. */
function isReportMismatched(report: AnalysisReport): boolean {
  return (
    report.result.warnings.some((warning) => VALIDATION_MISMATCH_CODES.has(warning.code)) ||
    report.result.statements.some((statement) =>
      statement.warnings.some((warning) => VALIDATION_MISMATCH_CODES.has(warning.code)),
    )
  );
}

export function isStatementMismatched(report: AnalysisReport, statement?: Statement): boolean {
  if (isReportMismatched(report)) return true;
  return Boolean(
    statement?.warnings.some((warning) => VALIDATION_MISMATCH_CODES.has(warning.code)),
  );
}

export function mismatchedReportKeys(reports: readonly AnalysisReport[]): Set<string> {
  const keys = new Set<string>();
  for (const report of reports) {
    if (isReportMismatched(report)) keys.add(report.key);
  }
  return keys;
}

/** Kejadian ditahan bila seluruh buktinya berasal dari laporan yang gagal validasi. */
export function isEventMismatched(
  event: Pick<CanonicalEvent, 'evidence'>,
  mismatchedKeys: ReadonlySet<string>,
): boolean {
  return (
    event.evidence.length > 0 &&
    event.evidence.every((evidence) => mismatchedKeys.has(evidence.reportKey))
  );
}

export function projectMatches(event: CanonicalEvent, rules: Rules, project: string): boolean {
  if (project === 'semua') return true;
  const tag = rules.projectTags?.[event.id];
  if (project === 'tanpa') return !tag;
  return tag === project;
}

export function eventIsCard(event: CanonicalEvent, cardAccountKeys: ReadonlySet<string>): boolean {
  if (cardAccountKeys.has(event.accountKey)) return true;
  if (CARD_VARIANT_WORD.test(event.variant)) return true;
  return /kartu/i.test(event.provider) && /kartu/i.test(event.account ?? '');
}

export function eventIsWallet(event: CanonicalEvent): boolean {
  return WALLET_WORD.test(event.provider) || WALLET_WORD.test(event.variant);
}

export function fallbackAccountLabel(event: CanonicalEvent): string {
  const bca = bcaAccountLabel(event);
  if (bca) return bca;
  const account = event.account?.trim();
  if (account) return account;
  const name = [event.provider, event.variant].filter(Boolean).join(' · ');
  return name || 'Rekening';
}

/** Tambahkan nama penyedia bila dua rekening dari penyedia berbeda memakai nama tampilan sama. */
export function disambiguateAccountLabels(
  accounts: readonly { accountKey: string; label: string; provider: string }[],
): Map<string, string> {
  const providersByLabel = new Map<string, Set<string>>();
  for (const account of accounts) {
    const key = account.label.trim().toUpperCase();
    const providers = providersByLabel.get(key) ?? new Set<string>();
    providers.add(account.provider.trim().toUpperCase());
    providersByLabel.set(key, providers);
  }
  const out = new Map<string, string>();
  for (const account of accounts) {
    const key = account.label.trim().toUpperCase();
    const duplicate = (providersByLabel.get(key)?.size ?? 0) > 1;
    const provider = account.provider.trim();
    out.set(
      account.accountKey,
      duplicate && provider ? `${account.label} · ${provider}` : account.label,
    );
  }
  return out;
}

function isCardRepaymentDescription(description: string): boolean {
  return CARD_REPAYMENT_WORD.test(description);
}

/**
 * Event yang merupakan pelunasan pokok kartu kredit: entryType repayment,
 * keterangan pelunasan kartu kredit, atau debit yang cocok dengan kredit repayment kartu.
 */
export function cardRepaymentEventIds(events: readonly CanonicalEvent[]): Set<string> {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.entryType === 'repayment') ids.add(event.id);
    else if (isCardRepaymentDescription(event.description)) ids.add(event.id);
  }
  const credits = events
    .filter(
      (event) =>
        event.kind === 'credit' &&
        (ids.has(event.id) || isCardRepaymentDescription(event.description)),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const debits = events
    .filter((event) => event.kind === 'debit' && !ids.has(event.id))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const usedDebits = new Set<string>();
  for (const credit of credits) {
    const creditDay = dayNumber(credit.date);
    const amount = absMinor(credit);
    const debit = debits.find((candidate) => {
      if (usedDebits.has(candidate.id)) return false;
      if (candidate.accountKey === credit.accountKey) return false;
      if (candidate.amount.currency !== credit.amount.currency) return false;
      if (absMinor(candidate) !== amount) return false;
      const diff = Math.abs(dayNumber(candidate.date) - creditDay);
      return Number.isFinite(diff) && diff <= 3;
    });
    if (!debit) continue;
    usedDebits.add(debit.id);
    ids.add(debit.id);
    ids.add(credit.id);
  }
  return ids;
}

export interface RepaymentLegMatch {
  creditToDebit: Map<string, string>;
  matchedCreditIds: Set<string>;
}

/** Pasangkan kredit pelunasan dengan debit pelunasannya agar tidak dihitung dua kali. */
export function matchCardRepaymentLegs(
  events: readonly CanonicalEvent[],
  repaymentIds: ReadonlySet<string>,
  currency?: string,
): RepaymentLegMatch {
  const debits = events
    .filter(
      (event) =>
        repaymentIds.has(event.id) &&
        event.kind === 'debit' &&
        (currency === undefined || event.amount.currency === currency),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const credits = events
    .filter(
      (event) =>
        repaymentIds.has(event.id) &&
        event.kind === 'credit' &&
        (currency === undefined || event.amount.currency === currency),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const usedDebits = new Set<string>();
  const creditToDebit = new Map<string, string>();
  const matchedCreditIds = new Set<string>();
  for (const credit of credits) {
    const creditDay = dayNumber(credit.date);
    const amount = absMinor(credit);
    const debit = debits.find((candidate) => {
      if (usedDebits.has(candidate.id)) return false;
      if (candidate.accountKey === credit.accountKey) return false;
      if (candidate.amount.currency !== credit.amount.currency) return false;
      if (absMinor(candidate) !== amount) return false;
      const diff = Math.abs(dayNumber(candidate.date) - creditDay);
      return Number.isFinite(diff) && diff <= 3;
    });
    if (!debit) continue;
    usedDebits.add(debit.id);
    matchedCreditIds.add(credit.id);
    creditToDebit.set(credit.id, debit.id);
  }
  return { creditToDebit, matchedCreditIds };
}

/** Peran analisis bersama untuk monthly dan flow. */
export function resolveAnalysisRole(
  event: CanonicalEvent,
  ownershipClass: string | undefined,
  rules: Rules,
  repaymentIds: ReadonlySet<string>,
): AnalysisRole {
  if (repaymentIds.has(event.id)) return 'principal-repayment';
  if (ownershipClass === 'internal-transfer') return 'internal-transfer';
  if (ownershipClass === 'untracked') return 'untracked';
  if (ownershipClass === 'withdrawal') return 'withdrawal';
  if (ownershipClass === 'needs-review') return 'needs-review';
  const interestText = INTEREST_WORD.test(event.description);
  if (ownershipClass === 'income') {
    if (event.entryType === 'interest' || (event.kind === 'credit' && interestText)) {
      return 'interest-received';
    }
    return 'income';
  }
  if (event.entryType === 'tax' || /\b(?:PAJAK|TAX|PPh|PPN)\b/i.test(event.description)) {
    return 'tax';
  }
  if (event.entryType === 'fee') return 'fee';
  if (event.entryType === 'interest' || (event.kind === 'debit' && interestText)) {
    return 'interest-paid';
  }
  const resolved = resolveCategory(event, rules);
  if (resolved.categoryId === 'biaya-administrasi' || FEE_LIKE_WORD.test(event.description)) {
    return 'fee';
  }
  return 'expense-shopping';
}
