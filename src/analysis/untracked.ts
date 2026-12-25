import type { CanonicalEvent } from './events';
import { FEE_LIKE_WORD } from './shared';
import type { UntrackedDecision } from '../store';

export type UntrackedKind = 'cash-withdrawal' | 'wallet-topup';

type UntrackedState = 'pending' | UntrackedDecision;

export interface UntrackedCandidate {
  id: string;
  event: CanonicalEvent;
  sourceLabel: string;
  kind: UntrackedKind;
  relatedFees: CanonicalEvent[];
  state: UntrackedState;
}

export interface ResolvedUntrackedItem {
  key: string;
  decision: UntrackedDecision;
  decidedAt: string;
  candidate: UntrackedCandidate;
  canUndo: boolean;
}

const CASH_WITHDRAWAL_WORD = /\b(?:TARIK\s+TUNAI|PENARIKAN\s+TUNAI|ATM|CASH\s+WITHDRAWAL)\b/i;
const TOPUP_WORD = /\b(?:TOP\s*UP|TOPUP|ISI\s+SALDO)\b/i;

function isAdminFee(event: CanonicalEvent): boolean {
  return event.entryType === 'fee' || FEE_LIKE_WORD.test(event.description);
}

export function isCashWithdrawal(event: CanonicalEvent): boolean {
  return (
    event.kind === 'debit' && !isAdminFee(event) && CASH_WITHDRAWAL_WORD.test(event.description)
  );
}

export function isTopupOutgoing(event: CanonicalEvent): boolean {
  return (
    event.kind === 'debit' &&
    !isAdminFee(event) &&
    (event.entryType === 'topup' || TOPUP_WORD.test(event.description))
  );
}

export interface UntrackedResolution {
  classification: 'untracked' | 'internal-transfer' | 'withdrawal' | 'expense';
  pending?: UntrackedCandidate;
  resolved?: ResolvedUntrackedItem;
  promoteToInternalTransfer: boolean;
}

export function resolveUntrackedEvent(input: {
  event: CanonicalEvent;
  sourceLabel: string;
  kind: UntrackedKind;
  relatedFees: CanonicalEvent[];
  decisionRecord?: { decision: UntrackedDecision; decidedAt: string };
}): UntrackedResolution {
  const candidate: UntrackedCandidate = {
    id: input.event.id,
    event: input.event,
    sourceLabel: input.sourceLabel,
    kind: input.kind,
    relatedFees: input.relatedFees,
    state: input.decisionRecord ? input.decisionRecord.decision : 'pending',
  };

  if (!input.decisionRecord) {
    return {
      classification: 'untracked',
      pending: candidate,
      promoteToInternalTransfer: false,
    };
  }

  const resolved: ResolvedUntrackedItem = {
    key: input.event.id,
    decision: input.decisionRecord.decision,
    decidedAt: input.decisionRecord.decidedAt,
    candidate,
    canUndo: true,
  };

  if (input.decisionRecord.decision === 'internal-once') {
    return {
      classification: 'internal-transfer',
      resolved,
      promoteToInternalTransfer: true,
    };
  }

  return {
    classification: input.decisionRecord.decision === 'withdrawal' ? 'withdrawal' : 'expense',
    resolved,
    promoteToInternalTransfer: false,
  };
}
