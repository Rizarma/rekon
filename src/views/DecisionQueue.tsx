import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import type { EventsAnalysis, ResolvedDedupeDecision } from '../analysis/events';
import type { MatchingAnalysis, ResolvedMatchDecision } from '../analysis/matching';
import type {
  OwnershipAnalysis,
  ResolvedTransferItem,
  ResolvedUntrackedItem,
  TransferCandidate,
  UntrackedCandidate,
} from '../analysis/ownership';
import type { StorageStatus } from '../Data';
import { RememberAccountDialog } from '../dialogs/RememberAccountDialog';
import { ArchiveIcon, CheckIcon, FileIcon } from '../icons';
import { formatUnsignedMoney } from '../model';
import { DuplicateReviewCard } from '../review/DuplicateReviewCard';
import { GoPayGojekReviewCard } from '../review/GoPayGojekReviewCard';
import { TransferReviewCard } from '../review/TransferReviewCard';
import { UntrackedReviewCard } from '../review/UntrackedReviewCard';
import type { TransferDecision } from '../store';
import { formatDecisionTime, formatDisplayDate } from '../ui/format';

type ReviewTab = 'pending' | 'resolved';
type ReviewBusyAction =
  'merge' | 'separate' | 'confirm' | 'once' | 'remember' | 'not-internal' | 'withdrawal';

const EMPTY_MATCHING: MatchingAnalysis = {
  matchedPairs: [],
  candidates: [],
  resolved: [],
  estimates: [],
  orphanDecisionKeys: [],
};

const EMPTY_OWNERSHIP: OwnershipAnalysis = {
  classifications: {},
  transfers: [],
  candidates: [],
  resolved: [],
  untracked: [],
  untrackedCandidates: [],
  resolvedUntracked: [],
  withdrawals: [],
  internalTransfers: [],
  pairs: [],
  rememberedAccounts: [],
  orphanDecisionKeys: [],
};

export interface DecisionQueueProps {
  hasReports: boolean;
  eventsAnalysis: EventsAnalysis;
  matchingAnalysis?: MatchingAnalysis;
  ownershipAnalysis?: OwnershipAnalysis;
  storageStatus?: StorageStatus;
  locked?: boolean;
  busyKey?: string | null;
  busyAction?: ReviewBusyAction;
  errors?: Record<string, string | undefined>;
  initialTab?: ReviewTab;
  focusTransferRequest?: boolean;
  onFocusTransferHandled?: () => void;
  onViewTransactions?: () => void;
  onImportReport?: () => void;
  onDedupeDecision?: (key: string, decision: 'merge' | 'separate') => void;
  onUndoDedupe?: (key: string) => void;
  onMatchDecision?: (key: string, decision: 'confirmed' | 'separated') => void;
  onUndoMatch?: (key: string) => void;
  onTransferDecision?: (
    key: string,
    decision: TransferDecision,
  ) => Promise<boolean | void> | boolean | void;
  onUndoTransfer?: (key: string) => Promise<boolean | void> | boolean | void;
  onRememberTransfer?: (candidate: TransferCandidate) => Promise<boolean | void> | boolean | void;
  onUntrackedDecision?: (
    key: string,
    decision: TransferDecision,
  ) => Promise<boolean | void> | boolean | void;
  onUndoUntracked?: (key: string) => Promise<boolean | void> | boolean | void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

const CANDIDATE_LIMIT = 10;

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function isVirtualAccountTransfer(candidate: TransferCandidate): boolean {
  return candidate.destinationKind === 'virtual-account';
}

function orderTransfersForReview(candidates: TransferCandidate[]): TransferCandidate[] {
  return [
    ...candidates.filter(
      (candidate) => !isVirtualAccountTransfer(candidate) && candidate.canRemember,
    ),
    ...candidates.filter(isVirtualAccountTransfer),
    ...candidates.filter(
      (candidate) => !isVirtualAccountTransfer(candidate) && !candidate.canRemember,
    ),
  ];
}

function nextTransferIdAfterRemoval(
  candidates: TransferCandidate[],
  removedId: string,
  excludeDestinationKey?: string,
): string | null {
  const ordered = orderTransfersForReview(candidates);
  const position = ordered.findIndex((candidate) => candidate.id === removedId);
  const remaining = ordered.filter(
    (candidate) => candidate.id !== removedId && candidate.destinationKey !== excludeDestinationKey,
  );
  if (remaining.length === 0) return null;
  if (position < 0) return remaining[0]?.id ?? null;
  return remaining[Math.min(position, remaining.length - 1)]?.id ?? null;
}

function dedupeResultCopy(decision: 'merge' | 'separate'): string {
  return decision === 'merge'
    ? 'Transactions merged. All source evidence is available.'
    : 'Both transactions stay separate.';
}

function matchSubject(item: ResolvedMatchDecision): string {
  const service = item.candidate.gojek.row.service;
  const merchant = item.candidate.gojek.description;
  const detail = service ? `${service} · ${merchant}` : merchant;
  return `${formatDisplayDate(item.candidate.date)} · ${detail} · ${formatUnsignedMoney(item.candidate.amount)}`;
}

function matchResultCopy(decision: 'confirmed' | 'separated'): string {
  return decision === 'confirmed'
    ? 'Payment and order matched. Spending is counted once.'
    : 'Payment and order separated.';
}

function transferResultCopy(decision: ResolvedTransferItem['decision']): string {
  if (decision === 'internal-once') return 'Internal transfer once';
  if (decision === 'internal-remembered') return 'Internal transfer · account remembered';
  return 'Not an internal transfer';
}

function untrackedResultCopy(decision: TransferDecision): string {
  if (decision === 'withdrawal') return 'Cash withdrawal · not Spending';
  if (decision === 'internal-once') return 'Internal transfer';
  return 'Marked as Spending';
}

function ResolvedDedupeRow({
  item,
  onlySession,
  locked,
  busy,
  error,
  onUndo,
}: {
  item: ResolvedDedupeDecision;
  onlySession: boolean;
  locked: boolean;
  busy: boolean;
  error?: string;
  onUndo?: () => void;
}) {
  const undoDisabled = locked || busy || !item.canUndo;
  return (
    <li className="resolved-item sy-panel" data-decision-key={item.key}>
      <div className="resolved-head">
        <span className="resolved-kind sy-eyebrow">Duplicate</span>
        <time className="resolved-time" dateTime={item.decidedAt}>
          {formatDecisionTime(item.decidedAt)}
        </time>
        {onlySession && <span className="session-chip">This session only</span>}
      </div>
      <p className="resolved-subject">
        {formatDisplayDate(item.date)} · {item.description} · {formatUnsignedMoney(item.amount)}
      </p>
      <p className="resolved-result">{dedupeResultCopy(item.decision)}</p>
      <div className="resolved-meta">
        <span className="resolved-evidence">
          {item.canUndo
            ? `${plural(item.evidenceCount, 'source evidence', 'source evidence')}`
            : `${item.evidenceCount} evidence remaining`}
        </span>
        <button
          type="button"
          className="sy-btn sy-btn--small resolved-undo"
          onClick={onUndo}
          disabled={undoDisabled}
          title={!item.canUndo ? 'Comparison evidence is no longer available.' : undefined}
        >
          Undo
        </button>
      </div>
      {!item.canUndo && (
        <p className="resolved-help">Comparison evidence is no longer available.</p>
      )}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
    </li>
  );
}

function ResolvedMatchRow({
  item,
  onlySession,
  locked,
  busy,
  error,
  onUndo,
}: {
  item: ResolvedMatchDecision;
  onlySession: boolean;
  locked: boolean;
  busy: boolean;
  error?: string;
  onUndo?: () => void;
}) {
  const undoDisabled = locked || busy || !item.canUndo;
  const evidenceCount = item.candidate.gopay.evidence.length + item.candidate.gojek.evidence.length;
  return (
    <li className="resolved-item sy-panel" data-decision-key={item.key}>
      <div className="resolved-head">
        <span className="resolved-kind sy-eyebrow">GoPay-Gojek</span>
        <time className="resolved-time" dateTime={item.decidedAt}>
          {formatDecisionTime(item.decidedAt)}
        </time>
        {onlySession && <span className="session-chip">This session only</span>}
      </div>
      <p className="resolved-subject">{matchSubject(item)}</p>
      <p className="resolved-result">{matchResultCopy(item.decision)}</p>
      <div className="resolved-meta">
        <span className="resolved-evidence">
          {item.canUndo
            ? plural(evidenceCount, 'source evidence', 'source evidence')
            : `${evidenceCount} evidence remaining`}
        </span>
        <button
          type="button"
          className="sy-btn sy-btn--small resolved-undo"
          onClick={onUndo}
          disabled={undoDisabled}
          title={!item.canUndo ? 'Comparison evidence is no longer available.' : undefined}
        >
          Undo
        </button>
      </div>
      {!item.canUndo && (
        <p className="resolved-help">Comparison evidence is no longer available.</p>
      )}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
    </li>
  );
}

function ResolvedTransferRow({
  item,
  onlySession,
  locked,
  busy,
  error,
  onUndo,
  onEdit,
}: {
  item: ResolvedTransferItem;
  onlySession: boolean;
  locked: boolean;
  busy: boolean;
  error?: string;
  onUndo?: () => void;
  onEdit?: () => void;
}) {
  const internal = item.decision !== 'not-internal';
  const undoDisabled = locked || busy || !item.canUndo;
  return (
    <li className="resolved-item sy-panel" data-decision-key={item.key}>
      <div className="resolved-head">
        <span className="resolved-kind sy-eyebrow">
          {internal ? 'Internal transfer' : 'Transfer'}
        </span>
        <time className="resolved-time" dateTime={item.decidedAt}>
          {formatDecisionTime(item.decidedAt)}
        </time>
        {onlySession && <span className="session-chip">This session only</span>}
      </div>
      <p className="resolved-subject">
        {formatDisplayDate(item.candidate.event.date)} · {item.candidate.event.description} ·{' '}
        {formatUnsignedMoney(item.candidate.event.amount)}
      </p>
      <p className="resolved-result">{transferResultCopy(item.decision)}</p>
      <div className="resolved-meta">
        <span className="resolved-evidence">
          {plural(item.candidate.event.evidence.length, 'source evidence', 'source evidence')}
        </span>
        <button
          type="button"
          className="sy-btn sy-btn--small resolved-undo"
          onClick={onEdit}
          disabled={locked || busy}
        >
          Change marking
        </button>
        <button
          type="button"
          className="sy-btn sy-btn--small resolved-undo"
          onClick={onUndo}
          disabled={undoDisabled}
          title={
            !item.canUndo
              ? 'Follows a remembered account rule. Forget the destination account in Sources to return it to Needs decision.'
              : undefined
          }
        >
          Undo
        </button>
        {!item.canUndo && (
          <a
            className="sy-btn sy-btn--small resolved-undo"
            href="transactions?mode=sources&focus=rules"
          >
            Open Saved rules
          </a>
        )}
      </div>
      {!item.canUndo && (
        <p className="resolved-help">
          This transfer follows a remembered account rule. Forget the destination account in Sources
          to return it to Needs decision.
        </p>
      )}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
    </li>
  );
}

function ResolvedUntrackedRow({
  item,
  onlySession,
  locked,
  busy,
  error,
  onUndo,
  onEdit,
}: {
  item: ResolvedUntrackedItem;
  onlySession: boolean;
  locked: boolean;
  busy: boolean;
  error?: string;
  onUndo?: () => void;
  onEdit?: () => void;
}) {
  const undoDisabled = locked || busy || !item.canUndo;
  return (
    <li className="resolved-item sy-panel" data-decision-key={item.key}>
      <div className="resolved-head">
        <span className="resolved-kind sy-eyebrow">
          {item.candidate.kind === 'cash-withdrawal' ? 'Cash withdrawal' : 'Wallet top-up'}
        </span>
        <time className="resolved-time" dateTime={item.decidedAt}>
          {formatDecisionTime(item.decidedAt)}
        </time>
        {onlySession && <span className="session-chip">This session only</span>}
      </div>
      <p className="resolved-subject">
        {formatDisplayDate(item.candidate.event.date)} · {item.candidate.event.description} ·{' '}
        {formatUnsignedMoney(item.candidate.event.amount)}
      </p>
      <p className="resolved-result">{untrackedResultCopy(item.decision)}</p>
      <div className="resolved-meta">
        <span className="resolved-evidence">
          {plural(item.candidate.event.evidence.length, 'source evidence', 'source evidence')}
        </span>
        <button
          type="button"
          className="sy-btn sy-btn--small resolved-undo"
          onClick={onEdit}
          disabled={locked || busy}
        >
          Change marking
        </button>
        <button
          type="button"
          className="sy-btn sy-btn--small resolved-undo"
          onClick={onUndo}
          disabled={undoDisabled}
        >
          Undo
        </button>
      </div>
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
    </li>
  );
}

/** Decision queue reused inside the Transactions decision mode. */
export function DecisionQueue({
  hasReports,
  eventsAnalysis,
  matchingAnalysis = EMPTY_MATCHING,
  ownershipAnalysis = EMPTY_OWNERSHIP,
  storageStatus = 'ready',
  locked = false,
  busyKey = null,
  busyAction,
  errors = {},
  initialTab = 'pending',
  focusTransferRequest = false,
  onFocusTransferHandled,
  onViewTransactions,
  onImportReport,
  onDedupeDecision,
  onUndoDedupe,
  onMatchDecision,
  onUndoMatch,
  onTransferDecision,
  onUndoTransfer,
  onRememberTransfer,
  onUntrackedDecision,
  onUndoUntracked,
  onOpenPage,
}: DecisionQueueProps) {
  const [tab, setTab] = useState<ReviewTab>(initialTab);
  const [visibleDuplicates, setVisibleDuplicates] = useState(CANDIDATE_LIMIT);
  const [visibleMatches, setVisibleMatches] = useState(CANDIDATE_LIMIT);
  const [visibleUntracked, setVisibleUntracked] = useState(CANDIDATE_LIMIT);
  const [selectedTransferId, setSelectedTransferId] = useState<string | null>(null);
  const [rememberTarget, setRememberTarget] = useState<TransferCandidate | null>(null);
  const [rememberBusy, setRememberBusy] = useState(false);
  const [rememberError, setRememberError] = useState<string | null>(null);
  const [editingTransferKey, setEditingTransferKey] = useState<string | null>(null);
  const [editingUntrackedKey, setEditingUntrackedKey] = useState<string | null>(null);
  const pendingTabRef = useRef<HTMLButtonElement | null>(null);
  const resolvedTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!focusTransferRequest || storageStatus === 'loading') return;
    if (tab !== 'pending') {
      setTab('pending');
      return;
    }
    const heading = document.getElementById('transfer-section-title');
    const target = heading ?? document.getElementById('transactions-panel-decision');
    if (!target) return;
    target.scrollIntoView({ block: 'start' });
    target.focus();
    onFocusTransferHandled?.();
    // The request is cleared by the parent after the target has received focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    focusTransferRequest,
    storageStatus,
    tab,
    hasReports,
    eventsAnalysis,
    matchingAnalysis,
    ownershipAnalysis,
  ]);

  const duplicateCount = eventsAnalysis.candidates.length;
  const matchCount = matchingAnalysis.candidates.length;
  const transferCount = ownershipAnalysis.candidates.length;
  const untrackedCount = ownershipAnalysis.untrackedCandidates.length;
  const pendingCount = duplicateCount + matchCount + transferCount + untrackedCount;
  const resolvedCount =
    eventsAnalysis.resolved.length +
    matchingAnalysis.resolved.length +
    ownershipAnalysis.resolved.length +
    ownershipAnalysis.resolvedUntracked.length;
  const onlySession = storageStatus === 'unavailable';

  const selectTab = (next: ReviewTab): void => {
    setTab(next);
    if (next === 'pending') pendingTabRef.current?.focus();
    else resolvedTabRef.current?.focus();
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home') {
      selectTab('pending');
      return;
    }
    if (event.key === 'End') {
      selectTab('resolved');
      return;
    }
    selectTab(tab === 'pending' ? 'resolved' : 'pending');
  };

  const visibleCandidates = eventsAnalysis.candidates.slice(0, visibleDuplicates);
  const remainingCandidates = duplicateCount - visibleCandidates.length;
  const visibleMatchCandidates = matchingAnalysis.candidates.slice(0, visibleMatches);
  const remainingMatches = matchCount - visibleMatchCandidates.length;
  const visibleUntrackedCandidates = ownershipAnalysis.untrackedCandidates.slice(
    0,
    visibleUntracked,
  );
  const remainingUntracked = untrackedCount - visibleUntrackedCandidates.length;
  const repeatTransfers = ownershipAnalysis.candidates.filter(
    (candidate) => !isVirtualAccountTransfer(candidate) && candidate.canRemember,
  );
  const virtualAccountTransfers = ownershipAnalysis.candidates.filter(isVirtualAccountTransfer);
  const oneOffTransfers = ownershipAnalysis.candidates.filter(
    (candidate) => !isVirtualAccountTransfer(candidate) && !candidate.canRemember,
  );
  const activeTransfer =
    ownershipAnalysis.candidates.find((candidate) => candidate.id === selectedTransferId) ??
    orderTransfersForReview(ownershipAnalysis.candidates)[0];
  const activeTransferBusy = activeTransfer ? busyKey === activeTransfer.id : false;
  const railBusy = locked || Boolean(busyKey);

  const railItem = (candidate: TransferCandidate) => {
    const isActive = candidate.id === activeTransfer?.id;
    return (
      <button
        key={candidate.id}
        type="button"
        className={`transfer-rail-item${isActive ? ' is-active' : ''}`}
        aria-pressed={isActive}
        disabled={railBusy}
        onClick={() => setSelectedTransferId(candidate.id)}
      >
        <span className="transfer-rail-row">
          <span className="transfer-rail-amount">
            {formatUnsignedMoney(candidate.event.amount)}
          </span>
          <span className="transfer-rail-date">{formatDisplayDate(candidate.event.date)}</span>
        </span>
        <span className="transfer-rail-short" title={candidate.destinationLabel}>
          {candidate.destinationLabel}
        </span>
      </button>
    );
  };

  const decideActiveTransfer = async (
    candidate: TransferCandidate,
    decision: TransferDecision,
  ): Promise<void> => {
    const nextId = nextTransferIdAfterRemoval(ownershipAnalysis.candidates, candidate.id);
    const result = await onTransferDecision?.(candidate.id, decision);
    if (result === false) return;
    setSelectedTransferId(nextId);
  };

  const resolvedRows = [
    ...eventsAnalysis.resolved.map((item) => ({
      kind: 'dedupe' as const,
      item,
      decidedAt: item.decidedAt,
      key: `dupe-${item.key}`,
    })),
    ...matchingAnalysis.resolved.map((item) => ({
      kind: 'match' as const,
      item,
      decidedAt: item.decidedAt,
      key: `match-${item.key}`,
    })),
    ...ownershipAnalysis.resolved.map((item) => ({
      kind: 'transfer' as const,
      item,
      decidedAt: item.decidedAt,
      key: `transfer-${item.key}`,
    })),
    ...ownershipAnalysis.resolvedUntracked.map((item) => ({
      kind: 'untracked' as const,
      item,
      decidedAt: item.decidedAt,
      key: `untracked-${item.key}`,
    })),
  ].sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || a.key.localeCompare(b.key));

  const editingCandidate = editingTransferKey
    ? ownershipAnalysis.transfers.find((item) => item.id === editingTransferKey)
    : undefined;
  const editingUntrackedCandidate = editingUntrackedKey
    ? ownershipAnalysis.resolvedUntracked.find((item) => item.key === editingUntrackedKey)
    : undefined;
  const untrackedBusyAction =
    busyAction === 'once'
      ? ('internal-once' as const)
      : busyAction === 'not-internal' || busyAction === 'withdrawal'
        ? busyAction
        : undefined;

  const pendingRememberCount = rememberTarget
    ? ownershipAnalysis.candidates.filter(
        (item) =>
          item.id !== rememberTarget.id && item.destinationKey === rememberTarget.destinationKey,
      ).length
    : 0;

  const closeRememberDialog = (): void => {
    if (rememberBusy) return;
    setRememberTarget(null);
    setRememberError(null);
  };

  const confirmRemember = async (): Promise<void> => {
    if (!rememberTarget || rememberBusy) return;
    setRememberBusy(true);
    setRememberError(null);
    try {
      const result = await onRememberTransfer?.(rememberTarget);
      if (result === false) {
        setRememberError(
          'Destination account was not saved. Previous data is still in use. Try again.',
        );
        return;
      }
      if (editingTransferKey === rememberTarget.id) setEditingTransferKey(null);
      const nextId = nextTransferIdAfterRemoval(
        ownershipAnalysis.candidates,
        rememberTarget.id,
        rememberTarget.destinationKey,
      );
      setSelectedTransferId(nextId);
      setRememberTarget(null);
    } catch {
      setRememberError(
        'Destination account was not saved. Previous data is still in use. Try again.',
      );
    } finally {
      setRememberBusy(false);
    }
  };

  const runEditingAction = async (
    action: (() => Promise<boolean | void> | boolean | void) | undefined,
  ): Promise<void> => {
    const result = await action?.();
    if (result !== false) setEditingTransferKey(null);
  };

  const runEditingUntrackedAction = async (
    action: (() => Promise<boolean | void> | boolean | void) | undefined,
  ): Promise<void> => {
    const result = await action?.();
    if (result !== false) setEditingUntrackedKey(null);
  };

  return (
    <div className="decision-queue sy-tabpanel">
      {onlySession && (
        <div className="sy-notice" role="status">
          <div>
            <strong>Browser storage is unavailable.</strong>
            <p>Decisions and corrections last only until this page closes.</p>
          </div>
        </div>
      )}

      <div className="review-tabs sy-tabs" role="tablist" aria-label="Decision views">
        <button
          ref={pendingTabRef}
          type="button"
          role="tab"
          id="review-tab-pending"
          className={`review-tab sy-tab${tab === 'pending' ? ' is-active' : ''}`}
          aria-selected={tab === 'pending'}
          aria-controls="review-panel-pending"
          tabIndex={tab === 'pending' ? 0 : -1}
          onClick={() => setTab('pending')}
          onKeyDown={onTabKeyDown}
        >
          Pending ({pendingCount})
        </button>
        <button
          ref={resolvedTabRef}
          type="button"
          role="tab"
          id="review-tab-resolved"
          className={`review-tab sy-tab${tab === 'resolved' ? ' is-active' : ''}`}
          aria-selected={tab === 'resolved'}
          aria-controls="review-panel-resolved"
          tabIndex={tab === 'resolved' ? 0 : -1}
          onClick={() => setTab('resolved')}
          onKeyDown={onTabKeyDown}
        >
          Decided ({resolvedCount})
        </button>
      </div>

      {tab === 'pending' ? (
        <div
          className="review-panel sy-tabpanel"
          id="review-panel-pending"
          role="tabpanel"
          aria-labelledby="review-tab-pending"
        >
          {!hasReports ? (
            <section
              className="sy-panel sy-empty-state"
              data-empty-state="no-reports"
              aria-labelledby="reviews-empty-title"
            >
              <span className="sy-empty-icon" aria-hidden="true">
                <FileIcon size={18} />
              </span>
              <h2 id="reviews-empty-title">No reports to review yet</h2>
              <p>
                Import reports first to check possible duplicates, GoPay-Gojek matches, transfers,
                and untracked funds.
              </p>
              {onImportReport ? (
                <button
                  type="button"
                  className="sy-btn sy-btn--primary"
                  onClick={onImportReport}
                  disabled={locked}
                >
                  Add a report
                </button>
              ) : (
                <a className="sy-btn sy-btn--primary" href="transactions?mode=sources">
                  Add a report
                </a>
              )}
            </section>
          ) : pendingCount === 0 ? (
            <section
              className="sy-panel sy-empty-state"
              data-empty-state="nothing-to-review"
              aria-labelledby="reviews-nothing-title"
            >
              <span className="empty-check sy-empty-check" aria-hidden="true">
                <CheckIcon size={18} />
              </span>
              <h2 id="reviews-nothing-title">Nothing needs decision</h2>
              <p>
                All duplicate candidates, GoPay-Gojek matches, outgoing transfers, and untracked
                funds are decided.
              </p>
              <div className="sy-empty-actions">
                <a className="sy-btn sy-btn--primary" href="transactions?mode=sources">
                  Open Sources
                </a>
                <button
                  type="button"
                  className="sy-btn sy-btn--ghost"
                  onClick={() => onViewTransactions?.()}
                >
                  View all transactions
                </button>
              </div>
            </section>
          ) : (
            <>
              {visibleCandidates.length > 0 && (
                <section className="review-section" aria-labelledby="duplicate-section-title">
                  <div className="review-section-head">
                    <h2 id="duplicate-section-title">Possible duplicate transactions</h2>
                    <span className="review-section-count">
                      {plural(duplicateCount, 'candidate')}
                    </span>
                  </div>
                  <div className="review-card-list">
                    {visibleCandidates.map((candidate) => (
                      <DuplicateReviewCard
                        key={candidate.id}
                        candidate={candidate}
                        locked={locked}
                        busy={busyKey === candidate.id}
                        {...(busyKey === candidate.id
                          ? { busyAction: busyAction === 'merge' ? 'merge' : 'separate' }
                          : {})}
                        error={errors[candidate.id] ?? null}
                        onMerge={() => onDedupeDecision?.(candidate.id, 'merge')}
                        onSeparate={() => onDedupeDecision?.(candidate.id, 'separate')}
                        {...(onOpenPage ? { onOpenPage } : {})}
                      />
                    ))}
                  </div>
                  {remainingCandidates > 0 && (
                    <button
                      type="button"
                      className="sy-btn sy-btn--ghost show-more"
                      onClick={() => setVisibleDuplicates((count) => count + CANDIDATE_LIMIT)}
                    >
                      Show {remainingCandidates} more candidates
                    </button>
                  )}
                </section>
              )}
              {visibleMatchCandidates.length > 0 && (
                <section className="review-section" aria-labelledby="match-section-title">
                  <div className="review-section-head">
                    <h2 id="match-section-title">GoPay and Gojek matches</h2>
                    <span className="review-section-count">{plural(matchCount, 'candidate')}</span>
                  </div>
                  <div className="review-card-list">
                    {visibleMatchCandidates.map((candidate) => (
                      <GoPayGojekReviewCard
                        key={candidate.id}
                        candidate={candidate}
                        locked={locked}
                        busy={busyKey === candidate.id}
                        {...(busyKey === candidate.id
                          ? { busyAction: busyAction === 'confirm' ? 'confirm' : 'separate' }
                          : {})}
                        error={errors[candidate.id] ?? null}
                        onConfirm={() => onMatchDecision?.(candidate.id, 'confirmed')}
                        onSeparate={() => onMatchDecision?.(candidate.id, 'separated')}
                        {...(onOpenPage ? { onOpenPage } : {})}
                      />
                    ))}
                  </div>
                  {remainingMatches > 0 && (
                    <button
                      type="button"
                      className="sy-btn sy-btn--ghost show-more"
                      onClick={() => setVisibleMatches((count) => count + CANDIDATE_LIMIT)}
                    >
                      Show {remainingMatches} more candidates
                    </button>
                  )}
                </section>
              )}
              {visibleUntrackedCandidates.length > 0 && (
                <section className="review-section" aria-labelledby="untracked-section-title">
                  <div className="review-section-head">
                    <h2 id="untracked-section-title">Untracked funds</h2>
                    <span className="review-section-count">
                      {plural(untrackedCount, 'candidate')}
                    </span>
                  </div>
                  <div className="review-card-list">
                    {visibleUntrackedCandidates.map((candidate: UntrackedCandidate) => (
                      <UntrackedReviewCard
                        key={candidate.id}
                        candidate={candidate}
                        locked={locked}
                        busy={busyKey === candidate.id}
                        {...(busyKey === candidate.id && untrackedBusyAction
                          ? { busyAction: untrackedBusyAction }
                          : {})}
                        error={errors[candidate.id] ?? null}
                        onDecide={(decision) => {
                          void onUntrackedDecision?.(candidate.id, decision);
                        }}
                        {...(onOpenPage ? { onOpenPage } : {})}
                      />
                    ))}
                  </div>
                  {remainingUntracked > 0 && (
                    <button
                      type="button"
                      className="sy-btn sy-btn--ghost show-more"
                      onClick={() => setVisibleUntracked((count) => count + CANDIDATE_LIMIT)}
                    >
                      Show {remainingUntracked} more candidates
                    </button>
                  )}
                </section>
              )}
              {activeTransfer && (
                <section
                  className="review-section transfer-review-section"
                  aria-labelledby="transfer-section-title"
                >
                  <div className="transfer-split">
                    <aside className="transfer-rail" aria-label="Transfer queue">
                      <div className="transfer-rail-head">
                        <h2 id="transfer-section-title" tabIndex={-1}>
                          Transfers to review
                        </h2>
                        <span className="review-section-count">
                          {plural(transferCount, 'candidate')}
                        </span>
                      </div>
                      {repeatTransfers.length > 0 && (
                        <div
                          className="transfer-rail-group"
                          role="group"
                          aria-label="Repeat destinations"
                        >
                          <p className="transfer-rail-label">
                            <span
                              className="transfer-rail-dot transfer-rail-dot--repeat"
                              aria-hidden="true"
                            />
                            <span>Repeat destinations</span>
                            <span className="transfer-rail-count">{repeatTransfers.length}</span>
                          </p>
                          <div className="transfer-rail-list">
                            {repeatTransfers.map((candidate) => railItem(candidate))}
                          </div>
                        </div>
                      )}
                      {virtualAccountTransfers.length > 0 && (
                        <div
                          className="transfer-rail-group"
                          role="group"
                          aria-label="Virtual accounts"
                        >
                          <p className="transfer-rail-label">
                            <span
                              className="transfer-rail-dot transfer-rail-dot--va"
                              aria-hidden="true"
                            />
                            <span>Virtual accounts</span>
                            <span className="transfer-rail-count">
                              {virtualAccountTransfers.length}
                            </span>
                          </p>
                          <div className="transfer-rail-list">
                            {virtualAccountTransfers.map((candidate) => railItem(candidate))}
                          </div>
                        </div>
                      )}
                      {oneOffTransfers.length > 0 && (
                        <div
                          className="transfer-rail-group"
                          role="group"
                          aria-label="One-off transfers"
                        >
                          <p className="transfer-rail-label">
                            <span className="transfer-rail-dot" aria-hidden="true" />
                            <span>One-off transfers</span>
                            <span className="transfer-rail-count">{oneOffTransfers.length}</span>
                          </p>
                          <div className="transfer-rail-list">
                            {oneOffTransfers.map((candidate) => railItem(candidate))}
                          </div>
                        </div>
                      )}
                    </aside>
                    <TransferReviewCard
                      key={activeTransfer.id}
                      candidate={activeTransfer}
                      locked={locked}
                      busy={activeTransferBusy}
                      {...(activeTransferBusy &&
                      (busyAction === 'once' ||
                        busyAction === 'remember' ||
                        busyAction === 'not-internal')
                        ? { busyAction }
                        : {})}
                      error={errors[activeTransfer.id] ?? null}
                      onMarkOnce={() => {
                        void decideActiveTransfer(activeTransfer, 'internal-once');
                      }}
                      onRemember={() => {
                        setRememberError(null);
                        setRememberTarget(activeTransfer);
                      }}
                      onNotInternal={() => {
                        void decideActiveTransfer(activeTransfer, 'not-internal');
                      }}
                      {...(onOpenPage ? { onOpenPage } : {})}
                    />
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      ) : (
        <div
          className="review-panel sy-tabpanel"
          id="review-panel-resolved"
          role="tabpanel"
          aria-labelledby="review-tab-resolved"
        >
          {editingCandidate && (
            <section
              className="review-section transfer-review-section"
              aria-labelledby="editing-transfer-title"
            >
              <div className="review-section-head">
                <h2 id="editing-transfer-title">Change marking</h2>
              </div>
              <TransferReviewCard
                candidate={editingCandidate}
                editing
                locked={locked}
                busy={busyKey === editingCandidate.id}
                {...(busyKey === editingCandidate.id &&
                (busyAction === 'once' ||
                  busyAction === 'remember' ||
                  busyAction === 'not-internal')
                  ? { busyAction }
                  : {})}
                error={errors[editingCandidate.id] ?? null}
                onMarkOnce={() => {
                  void runEditingAction(() =>
                    onTransferDecision?.(editingCandidate.id, 'internal-once'),
                  );
                }}
                onRemember={() => {
                  setRememberError(null);
                  setRememberTarget(editingCandidate);
                }}
                onNotInternal={() => {
                  void runEditingAction(() =>
                    onTransferDecision?.(editingCandidate.id, 'not-internal'),
                  );
                }}
                onCancelEdit={() => setEditingTransferKey(null)}
                {...(onOpenPage ? { onOpenPage } : {})}
              />
            </section>
          )}
          {editingUntrackedCandidate && (
            <section
              className="review-section transfer-review-section"
              aria-labelledby="editing-untracked-title"
            >
              <div className="review-section-head">
                <h2 id="editing-untracked-title">Change marking</h2>
              </div>
              <UntrackedReviewCard
                key={editingUntrackedCandidate.key}
                candidate={editingUntrackedCandidate.candidate}
                editing
                locked={locked}
                busy={busyKey === editingUntrackedCandidate.key}
                {...(busyKey === editingUntrackedCandidate.key && untrackedBusyAction
                  ? { busyAction: untrackedBusyAction }
                  : {})}
                error={errors[editingUntrackedCandidate.key] ?? null}
                onDecide={(decision) => {
                  void runEditingUntrackedAction(() =>
                    onUntrackedDecision?.(editingUntrackedCandidate.key, decision),
                  );
                }}
                onCancelEdit={() => setEditingUntrackedKey(null)}
                {...(onOpenPage ? { onOpenPage } : {})}
              />
            </section>
          )}
          {resolvedCount === 0 ? (
            <section
              className="sy-panel sy-empty-state"
              data-empty-state="no-decisions"
              aria-labelledby="reviews-no-decisions-title"
            >
              <span className="sy-empty-icon" aria-hidden="true">
                <ArchiveIcon size={18} />
              </span>
              <h2 id="reviews-no-decisions-title">No saved decisions yet</h2>
              <p>Decisions you save will appear here and can be undone.</p>
            </section>
          ) : (
            <section className="review-section" aria-labelledby="resolved-section-title">
              <div className="review-section-head">
                <h2 id="resolved-section-title">Decided</h2>
                <span className="review-section-count">{plural(resolvedCount, 'decision')}</span>
              </div>
              <ul className="resolved-list">
                {resolvedRows.map((row) => {
                  if (row.kind === 'dedupe') {
                    return (
                      <ResolvedDedupeRow
                        key={row.key}
                        item={row.item}
                        onlySession={onlySession}
                        locked={locked}
                        busy={busyKey === row.item.key}
                        error={errors[row.item.key]}
                        onUndo={() => onUndoDedupe?.(row.item.key)}
                      />
                    );
                  }
                  if (row.kind === 'match') {
                    return (
                      <ResolvedMatchRow
                        key={row.key}
                        item={row.item}
                        onlySession={onlySession}
                        locked={locked}
                        busy={busyKey === row.item.key}
                        error={errors[row.item.key]}
                        onUndo={() => onUndoMatch?.(row.item.key)}
                      />
                    );
                  }
                  if (row.kind === 'untracked') {
                    return (
                      <ResolvedUntrackedRow
                        key={row.key}
                        item={row.item}
                        onlySession={onlySession}
                        locked={locked}
                        busy={busyKey === row.item.key}
                        error={errors[row.item.key]}
                        onUndo={() => {
                          void onUndoUntracked?.(row.item.key);
                        }}
                        onEdit={() => {
                          setEditingUntrackedKey(row.item.key);
                        }}
                      />
                    );
                  }
                  return (
                    <ResolvedTransferRow
                      key={row.key}
                      item={row.item}
                      onlySession={onlySession}
                      locked={locked}
                      busy={busyKey === row.item.key}
                      error={errors[row.item.key]}
                      onUndo={() => {
                        void onUndoTransfer?.(row.item.key);
                      }}
                      onEdit={() => {
                        setEditingTransferKey(row.item.key);
                        setRememberError(null);
                      }}
                    />
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}

      {rememberTarget && (
        <RememberAccountDialog
          open
          candidate={rememberTarget}
          pendingCount={pendingRememberCount}
          busy={rememberBusy}
          error={rememberError}
          onCancel={closeRememberDialog}
          onConfirm={() => void confirmRemember()}
        />
      )}
    </div>
  );
}
