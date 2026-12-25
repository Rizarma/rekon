import type { ResolvedDedupeDecision } from '../analysis/events';
import type { ResolvedMatchDecision } from '../analysis/matching';
import type { ResolvedTransferItem, ResolvedUntrackedItem } from '../analysis/ownership';
import { formatUnsignedMoney } from '../model';
import type { UntrackedDecision } from '../store';
import { formatDecisionTime, formatDisplayDate } from '../ui/format';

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

function untrackedResultCopy(decision: UntrackedDecision): string {
  if (decision === 'withdrawal') return 'Cash withdrawal · not Spending';
  if (decision === 'internal-once') return 'Internal transfer';
  return 'Marked as Spending';
}

export function ResolvedDedupeRow({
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

export function ResolvedMatchRow({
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

export function ResolvedTransferRow({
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

export function ResolvedUntrackedRow({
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
