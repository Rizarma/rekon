import type { CanonicalEvent } from './events';
import type { RememberedAccountRecord, Rules, TransferDecision } from '../store';

type OwnershipClassification =
  'expense' | 'income' | 'internal-transfer' | 'untracked' | 'needs-review';

type TransferState =
  'pending' | 'internal-once' | 'not-internal' | 'internal-remembered' | 'paired';

export interface TransferCandidate {
  id: string;
  event: CanonicalEvent;
  sourceLabel: string;
  destinationLabel: string;
  destinationKey: string;
  destinationExternalId?: string;
  canRemember: boolean;
  rememberDisabledReason?: string;
  relatedFees: CanonicalEvent[];
  pairedWithId?: string;
  rememberedRuleId?: string;
  state: TransferState;
}

export interface ResolvedTransferItem {
  key: string;
  decision: TransferDecision | 'internal-remembered';
  decidedAt: string;
  candidate: TransferCandidate;
  canUndo: boolean;
  rememberedRuleId?: string;
}

interface RememberedAccountView extends RememberedAccountRecord {
  affectedEventIds: string[];
}

interface TransferPair {
  debitId: string;
  creditId: string;
}

export interface OwnershipAnalysis {
  classifications: Record<string, OwnershipClassification>;
  transfers: TransferCandidate[];
  candidates: TransferCandidate[];
  resolved: ResolvedTransferItem[];
  untracked: CanonicalEvent[];
  internalTransfers: CanonicalEvent[];
  pairs: TransferPair[];
  rememberedAccounts: RememberedAccountView[];
  orphanDecisionKeys: string[];
}

const TRANSFER_REMEMBER_DISABLED_REASON =
  'Identitas rekening tujuan belum bisa dipastikan. Kemiripan nama saja belum cukup untuk mengingat rekening ini.';

const TRANSFER_WORD = /\b(?:TRANSFER|TRSF|TRF|BI-?FAST|RTGS|SKN|KIRIM|PINDAH)\b/i;
const CASH_WITHDRAWAL_WORD = /\b(?:TARIK\s+TUNAI|PENARIKAN\s+TUNAI|ATM|CASH\s+WITHDRAWAL)\b/i;
const TOPUP_WORD = /\b(?:TOP\s*UP|TOPUP|ISI\s+SALDO)\b/i;
const INCOMING_TRANSFER_WORD =
  /\b(?:TRANSFER|TRSF|TRF|BI-?FAST|RTGS|SKN|TERIMA|MASUK|TOP\s*UP|TOPUP|SETORAN)\b/i;
const ADMIN_FEE_WORD = /\b(?:BIAYA\s+ADMIN|BIAYA\s+ADMINISTRASI|ADMINISTRASI|FEE|DENDA|MATERAI)\b/i;
const DESTINATION_TOKEN = /\b(?:REK|ACCT|AKUN|ACCOUNT)[-_][A-Z0-9-]{3,}\b/i;

function normalizeDescription(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function isAdminFeeEvent(event: CanonicalEvent): boolean {
  if (event.entryType === 'fee') return true;
  return event.entryType === undefined && ADMIN_FEE_WORD.test(event.description);
}

function isCashWithdrawal(event: CanonicalEvent): boolean {
  return (
    event.kind === 'debit' &&
    !isAdminFeeEvent(event) &&
    CASH_WITHDRAWAL_WORD.test(event.description)
  );
}

function isTopupOutgoing(event: CanonicalEvent): boolean {
  return (
    event.kind === 'debit' &&
    !isAdminFeeEvent(event) &&
    (event.entryType === 'topup' || TOPUP_WORD.test(event.description))
  );
}

function isOutgoingTransferLike(event: CanonicalEvent): boolean {
  if (event.kind !== 'debit' || isAdminFeeEvent(event)) return false;
  if (isCashWithdrawal(event)) return true;
  if (event.entryType === 'payment' || event.entryType === 'purchase') return false;
  return (
    event.entryType === 'transfer' ||
    event.entryType === 'topup' ||
    isTopupOutgoing(event) ||
    (event.entryType === undefined && TRANSFER_WORD.test(event.description))
  );
}

function isIncomingTransferLike(event: CanonicalEvent): boolean {
  if (event.kind !== 'credit') return false;
  if (
    event.entryType === 'interest' ||
    event.entryType === 'tax' ||
    event.entryType === 'fee' ||
    event.entryType === 'repayment' ||
    event.entryType === 'purchase' ||
    event.entryType === 'payment'
  ) {
    return false;
  }
  return (
    event.entryType === 'transfer' ||
    event.entryType === 'topup' ||
    INCOMING_TRANSFER_WORD.test(event.description)
  );
}

function dayNumber(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function destinationInfo(description: string): {
  label: string;
  token?: string;
  key: string;
  canRemember: boolean;
} {
  const match = DESTINATION_TOKEN.exec(description);
  const token = match ? match[0].toUpperCase() : undefined;
  const stripped = normalizeDescription(description)
    .replace(/^(?:TRANSFER|TRSF|TRF|KIRIM|PINDAH)\s+(?:KE\s+)?/i, '')
    .replace(/^TOP\s*UP\s+/i, '')
    .trim();
  return {
    label: stripped || normalizeDescription(description),
    ...(token ? { token } : {}),
    key: token ? `acct:${token}` : `unresolved:${normalizeDescription(description).toUpperCase()}`,
    canRemember: Boolean(token),
  };
}

function sourceLabel(event: CanonicalEvent): string {
  return [event.provider, event.account ?? event.variant].filter(Boolean).join(' · ');
}

export function withTransferDecision(
  rules: Rules,
  eventId: string,
  decision: TransferDecision,
  decidedAt: string,
): Rules {
  return {
    ...rules,
    transferDecisions: {
      ...(rules.transferDecisions ?? {}),
      [eventId]: { decision, decidedAt },
    },
  };
}

export function withoutTransferDecision(rules: Rules, eventId: string): Rules {
  const next = { ...(rules.transferDecisions ?? {}) };
  delete next[eventId];
  return { ...rules, transferDecisions: next };
}

export function withRememberedAccount(
  rules: Rules,
  candidate: TransferCandidate,
  decidedAt: string,
): Rules {
  if (!candidate.canRemember || !candidate.destinationExternalId) return rules;
  const record: RememberedAccountRecord = {
    id: candidate.destinationKey,
    identityKey: candidate.destinationKey,
    label: candidate.destinationLabel,
    sourceExternalId: candidate.destinationExternalId,
    createdAt: decidedAt,
  };
  return {
    ...rules,
    rememberedAccounts: { ...(rules.rememberedAccounts ?? {}), [record.id]: record },
  };
}

export function withoutRememberedAccount(rules: Rules, ruleId: string): Rules {
  const next = { ...(rules.rememberedAccounts ?? {}) };
  delete next[ruleId];
  return { ...rules, rememberedAccounts: next };
}

/**
 * Menganalisis transfer keluar, pasangan transfer internal, aturan rekening
 * yang diingat, biaya admin, dan Dana belum terlacak dari kejadian kanonik.
 */
export function analyzeOwnership(
  events: readonly CanonicalEvent[],
  rules: Rules,
): OwnershipAnalysis {
  const eventById = new Map(events.map((event) => [event.id, event]));
  const decisions = rules.transferDecisions ?? {};
  const rememberedRules = rules.rememberedAccounts ?? {};
  const classifications: Record<string, OwnershipClassification> = {};
  const orphanDecisionKeys: string[] = [];

  const outgoing = events.filter(isOutgoingTransferLike);
  const incoming = events.filter(isIncomingTransferLike);

  const possibleByDebit = new Map<string, CanonicalEvent[]>();
  const possibleByCredit = new Map<string, CanonicalEvent[]>();
  for (const debit of outgoing) {
    const decision = decisions[debit.id]?.decision;
    if (decision === 'not-internal' || isCashWithdrawal(debit)) continue;
    const matches = incoming.filter((credit) => {
      if (credit.accountKey === debit.accountKey) return false;
      if (
        credit.amount.currency !== debit.amount.currency ||
        Math.abs(credit.amount.minor) !== Math.abs(debit.amount.minor)
      ) {
        return false;
      }
      const diff = Math.abs(dayNumber(credit.date) - dayNumber(debit.date));
      return Number.isFinite(diff) && diff <= 1;
    });
    if (matches.length > 0) possibleByDebit.set(debit.id, matches);
    for (const credit of matches) {
      const bucket = possibleByCredit.get(credit.id);
      if (bucket) bucket.push(debit);
      else possibleByCredit.set(credit.id, [debit]);
    }
  }

  const debitToCredit = new Map<string, string>();
  const creditToDebit = new Map<string, string>();
  for (const [debitId, credits] of possibleByDebit) {
    if (credits.length !== 1) continue;
    const credit = credits[0];
    if (!credit) continue;
    const back = possibleByCredit.get(credit.id) ?? [];
    if (back.length !== 1 || back[0]?.id !== debitId) continue;
    debitToCredit.set(debitId, credit.id);
    creditToDebit.set(credit.id, debitId);
  }

  for (const [debitId, creditId] of debitToCredit) {
    classifications[debitId] = 'internal-transfer';
    classifications[creditId] = 'internal-transfer';
  }

  const feeEvents = events.filter(isAdminFeeEvent);
  const transfers: TransferCandidate[] = [];
  const candidates: TransferCandidate[] = [];
  const resolved: ResolvedTransferItem[] = [];
  const rememberedAffected = new Map<string, string[]>();
  const processed = new Set<string>();

  const relatedFeesFor = (event: CanonicalEvent): CanonicalEvent[] =>
    feeEvents.filter((fee) => fee.accountKey === event.accountKey && fee.date === event.date);

  const baseCandidate = (event: CanonicalEvent): TransferCandidate => {
    const info = destinationInfo(event.description);
    return {
      id: event.id,
      event,
      sourceLabel: sourceLabel(event),
      destinationLabel: info.label,
      destinationKey: info.key,
      ...(info.token ? { destinationExternalId: info.token } : {}),
      canRemember: info.canRemember,
      ...(info.canRemember ? {} : { rememberDisabledReason: TRANSFER_REMEMBER_DISABLED_REASON }),
      relatedFees: relatedFeesFor(event),
      ...(debitToCredit.has(event.id) ? { pairedWithId: debitToCredit.get(event.id) } : {}),
      state: 'pending',
    };
  };

  for (const event of outgoing) {
    const isTopup = isTopupOutgoing(event);
    const pairedCreditId = debitToCredit.get(event.id);
    const info = destinationInfo(event.description);
    const rememberedRule = info.canRemember ? rememberedRules[info.key] : undefined;
    const decisionRecord = decisions[event.id];

    if (pairedCreditId) {
      const candidate = baseCandidate(event);
      candidate.pairedWithId = pairedCreditId;
      candidate.state = 'paired';
      classifications[event.id] = 'internal-transfer';
      transfers.push(candidate);
      processed.add(event.id);
      if (decisionRecord?.decision === 'internal-once') {
        candidate.state = 'internal-once';
        resolved.push({
          key: event.id,
          decision: 'internal-once',
          decidedAt: decisionRecord.decidedAt,
          candidate,
          canUndo: true,
        });
      } else if (rememberedRule) {
        candidate.state = 'internal-remembered';
        candidate.rememberedRuleId = rememberedRule.id;
        resolved.push({
          key: event.id,
          decision: 'internal-remembered',
          decidedAt: rememberedRule.createdAt,
          candidate,
          canUndo: false,
          rememberedRuleId: rememberedRule.id,
        });
        const list = rememberedAffected.get(rememberedRule.id) ?? [];
        list.push(event.id);
        rememberedAffected.set(rememberedRule.id, list);
      }
      continue;
    }

    if (isTopup || isCashWithdrawal(event)) {
      classifications[event.id] = 'untracked';
      processed.add(event.id);
      continue;
    }

    const candidate = baseCandidate(event);
    transfers.push(candidate);
    processed.add(event.id);

    if (decisionRecord?.decision === 'not-internal') {
      candidate.state = 'not-internal';
      classifications[event.id] = 'expense';
      resolved.push({
        key: event.id,
        decision: 'not-internal',
        decidedAt: decisionRecord.decidedAt,
        candidate,
        canUndo: true,
      });
    } else if (decisionRecord?.decision === 'internal-once') {
      candidate.state = 'internal-once';
      classifications[event.id] = 'internal-transfer';
      resolved.push({
        key: event.id,
        decision: 'internal-once',
        decidedAt: decisionRecord.decidedAt,
        candidate,
        canUndo: true,
      });
    } else if (rememberedRule) {
      candidate.state = 'internal-remembered';
      candidate.rememberedRuleId = rememberedRule.id;
      classifications[event.id] = 'internal-transfer';
      resolved.push({
        key: event.id,
        decision: 'internal-remembered',
        decidedAt: rememberedRule.createdAt,
        candidate,
        canUndo: false,
        rememberedRuleId: rememberedRule.id,
      });
      const list = rememberedAffected.get(rememberedRule.id) ?? [];
      list.push(event.id);
      rememberedAffected.set(rememberedRule.id, list);
    } else {
      candidate.state = 'pending';
      classifications[event.id] = 'needs-review';
      candidates.push(candidate);
    }
  }

  for (const [eventId, record] of Object.entries(decisions)) {
    const event = eventById.get(eventId);
    if (!event || !processed.has(eventId)) {
      orphanDecisionKeys.push(eventId);
      continue;
    }
    if (record.decision === 'not-internal' && !transfers.some((item) => item.id === eventId)) {
      orphanDecisionKeys.push(eventId);
    }
  }

  for (const event of events) {
    if (classifications[event.id]) continue;
    if (creditToDebit.has(event.id)) {
      classifications[event.id] = 'internal-transfer';
      continue;
    }
    classifications[event.id] = event.kind === 'credit' ? 'income' : 'expense';
  }

  const untracked = events.filter((event) => classifications[event.id] === 'untracked');
  const internalTransfers = events.filter(
    (event) => classifications[event.id] === 'internal-transfer',
  );
  const pairs: TransferPair[] = [...debitToCredit.entries()].map(([debitId, creditId]) => ({
    debitId,
    creditId,
  }));
  const rememberedAccounts: RememberedAccountView[] = Object.values(rememberedRules)
    .map((rule) => ({
      ...rule,
      affectedEventIds: rememberedAffected.get(rule.id) ?? [],
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

  candidates.sort((a, b) => a.event.date.localeCompare(b.event.date) || a.id.localeCompare(b.id));
  resolved.sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || a.key.localeCompare(b.key));

  return {
    classifications,
    transfers,
    candidates,
    resolved,
    untracked,
    internalTransfers,
    pairs,
    rememberedAccounts,
    orphanDecisionKeys,
  };
}
