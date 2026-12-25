import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import type { EventsAnalysis, ResolvedDedupeDecision } from '../analysis/events';
import type { MatchingAnalysis, ResolvedMatchDecision } from '../analysis/matching';
import type {
  OwnershipAnalysis,
  ResolvedTransferItem,
  TransferCandidate,
} from '../analysis/ownership';
import type { StorageStatus } from '../Data';
import { RememberAccountDialog } from '../dialogs/RememberAccountDialog';
import { ArchiveIcon, CheckIcon, FileIcon } from '../icons';
import { formatUnsignedMoney } from '../model';
import { DuplicateReviewCard } from '../review/DuplicateReviewCard';
import { GoPayGojekReviewCard } from '../review/GoPayGojekReviewCard';
import { TransferReviewCard } from '../review/TransferReviewCard';
import type { TransferDecision } from '../store';
import { formatDecisionTime, formatDisplayDate } from '../ui/format';

type ReviewTab = 'pending' | 'resolved';
type ReviewBusyAction = 'merge' | 'separate' | 'confirm' | 'once' | 'remember' | 'not-internal';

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
  onOpenPage?: (reportKey: string, page: number) => void;
}

const CANDIDATE_LIMIT = 10;

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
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
  onOpenPage,
}: DecisionQueueProps) {
  const [tab, setTab] = useState<ReviewTab>(initialTab);
  const [visibleDuplicates, setVisibleDuplicates] = useState(CANDIDATE_LIMIT);
  const [visibleMatches, setVisibleMatches] = useState(CANDIDATE_LIMIT);
  const [visibleTransfers, setVisibleTransfers] = useState(CANDIDATE_LIMIT);
  const [rememberTarget, setRememberTarget] = useState<TransferCandidate | null>(null);
  const [rememberBusy, setRememberBusy] = useState(false);
  const [rememberError, setRememberError] = useState<string | null>(null);
  const [editingTransferKey, setEditingTransferKey] = useState<string | null>(null);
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
  const pendingCount = duplicateCount + matchCount + transferCount;
  const resolvedCount =
    eventsAnalysis.resolved.length +
    matchingAnalysis.resolved.length +
    ownershipAnalysis.resolved.length;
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
  const visibleTransferCandidates = ownershipAnalysis.candidates.slice(0, visibleTransfers);
  const remainingTransfers = transferCount - visibleTransferCandidates.length;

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
  ].sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || a.key.localeCompare(b.key));

  const editingCandidate = editingTransferKey
    ? ownershipAnalysis.transfers.find((item) => item.id === editingTransferKey)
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
                Import reports first to check possible duplicates, GoPay-Gojek matches, and
                transfers.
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
                All duplicate candidates, GoPay-Gojek matches, and outgoing transfers are decided.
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
              {visibleTransferCandidates.length > 0 && (
                <section className="review-section" aria-labelledby="transfer-section-title">
                  <div className="review-section-head">
                    <h2 id="transfer-section-title" tabIndex={-1}>
                      Transfers to review
                    </h2>
                    <span className="review-section-count">
                      {plural(transferCount, 'candidate')}
                    </span>
                  </div>
                  <div className="review-card-list">
                    {visibleTransferCandidates.map((candidate) => (
                      <TransferReviewCard
                        key={candidate.id}
                        candidate={candidate}
                        locked={locked}
                        busy={busyKey === candidate.id}
                        {...(busyKey === candidate.id &&
                        (busyAction === 'once' ||
                          busyAction === 'remember' ||
                          busyAction === 'not-internal')
                          ? { busyAction }
                          : {})}
                        error={errors[candidate.id] ?? null}
                        onMarkOnce={() => {
                          void onTransferDecision?.(candidate.id, 'internal-once');
                        }}
                        onRemember={() => {
                          setRememberError(null);
                          setRememberTarget(candidate);
                        }}
                        onNotInternal={() => {
                          void onTransferDecision?.(candidate.id, 'not-internal');
                        }}
                        {...(onOpenPage ? { onOpenPage } : {})}
                      />
                    ))}
                  </div>
                  {remainingTransfers > 0 && (
                    <button
                      type="button"
                      className="sy-btn sy-btn--ghost show-more"
                      onClick={() => setVisibleTransfers((count) => count + CANDIDATE_LIMIT)}
                    >
                      Show {remainingTransfers} more candidates
                    </button>
                  )}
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
            <section className="review-section" aria-labelledby="editing-transfer-title">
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
