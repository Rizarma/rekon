import type { ReactNode } from 'react';

import type { ResolvedDedupeDecision } from '../analysis/events';
import type { ResolvedMatchDecision } from '../analysis/matching';
import type { ResolvedTransferItem, ResolvedUntrackedItem } from '../analysis/ownership';
import { formatUnsignedMoney } from '../model';
import type { UntrackedDecision } from '../store';
import { formatDecisionTime, formatDisplayDate, plural } from '../ui/format';

interface ResolvedRowCommonProps {
  onlySession: boolean;
  locked: boolean;
  busy: boolean;
  error?: string;
  onUndo?: () => void;
}

interface ResolvedRowShellProps {
  decisionKey: string;
  kindLabel: string;
  decidedAt: string;
  onlySession: boolean;
  subject: string;
  result: string;
  evidenceText: string;
  actions: ReactNode;
  helpText?: string;
  error?: string;
}

function ResolvedRowShell({
  decisionKey,
  kindLabel,
  decidedAt,
  onlySession,
  subject,
  result,
  evidenceText,
  actions,
  helpText,
  error,
}: ResolvedRowShellProps) {
  return (
    <li className="resolved-item sy-panel" data-decision-key={decisionKey}>
      <div className="resolved-head">
        <span className="resolved-kind sy-eyebrow">{kindLabel}</span>
        <time className="resolved-time" dateTime={decidedAt}>
          {formatDecisionTime(decidedAt)}
        </time>
        {onlySession && <span className="session-chip">This session only</span>}
      </div>
      <p className="resolved-subject">{subject}</p>
      <p className="resolved-result">{result}</p>
      <div className="resolved-meta">
        <span className="resolved-evidence">{evidenceText}</span>
        {actions}
      </div>
      {helpText && <p className="resolved-help">{helpText}</p>}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
    </li>
  );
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
}: ResolvedRowCommonProps & { item: ResolvedDedupeDecision }) {
  const undoDisabled = locked || busy || !item.canUndo;
  return (
    <ResolvedRowShell
      decisionKey={item.key}
      kindLabel="Duplicate"
      decidedAt={item.decidedAt}
      onlySession={onlySession}
      subject={`${formatDisplayDate(item.date)} · ${item.description} · ${formatUnsignedMoney(item.amount)}`}
      result={dedupeResultCopy(item.decision)}
      evidenceText={
        item.canUndo
          ? plural(item.evidenceCount, 'source evidence', 'source evidence')
          : `${item.evidenceCount} evidence remaining`
      }
      actions={
        <button
          type="button"
          className="sy-btn sy-btn--small resolved-undo"
          onClick={onUndo}
          disabled={undoDisabled}
          title={!item.canUndo ? 'Comparison evidence is no longer available.' : undefined}
        >
          Undo
        </button>
      }
      {...(!item.canUndo ? { helpText: 'Comparison evidence is no longer available.' } : {})}
      {...(error ? { error } : {})}
    />
  );
}

export function ResolvedMatchRow({
  item,
  onlySession,
  locked,
  busy,
  error,
  onUndo,
}: ResolvedRowCommonProps & { item: ResolvedMatchDecision }) {
  const undoDisabled = locked || busy || !item.canUndo;
  const evidenceCount = item.candidate.gopay.evidence.length + item.candidate.gojek.evidence.length;
  return (
    <ResolvedRowShell
      decisionKey={item.key}
      kindLabel="GoPay-Gojek"
      decidedAt={item.decidedAt}
      onlySession={onlySession}
      subject={matchSubject(item)}
      result={matchResultCopy(item.decision)}
      evidenceText={
        item.canUndo
          ? plural(evidenceCount, 'source evidence', 'source evidence')
          : `${evidenceCount} evidence remaining`
      }
      actions={
        <button
          type="button"
          className="sy-btn sy-btn--small resolved-undo"
          onClick={onUndo}
          disabled={undoDisabled}
          title={!item.canUndo ? 'Comparison evidence is no longer available.' : undefined}
        >
          Undo
        </button>
      }
      {...(!item.canUndo ? { helpText: 'Comparison evidence is no longer available.' } : {})}
      {...(error ? { error } : {})}
    />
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
}: ResolvedRowCommonProps & { item: ResolvedTransferItem; onEdit?: () => void }) {
  const internal = item.decision !== 'not-internal';
  const undoDisabled = locked || busy || !item.canUndo;
  return (
    <ResolvedRowShell
      decisionKey={item.key}
      kindLabel={internal ? 'Internal transfer' : 'Transfer'}
      decidedAt={item.decidedAt}
      onlySession={onlySession}
      subject={`${formatDisplayDate(item.candidate.event.date)} · ${item.candidate.event.description} · ${formatUnsignedMoney(item.candidate.event.amount)}`}
      result={transferResultCopy(item.decision)}
      evidenceText={plural(
        item.candidate.event.evidence.length,
        'source evidence',
        'source evidence',
      )}
      actions={
        <>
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
        </>
      }
      {...(!item.canUndo
        ? {
            helpText:
              'This transfer follows a remembered account rule. Forget the destination account in Sources to return it to Needs decision.',
          }
        : {})}
      {...(error ? { error } : {})}
    />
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
}: ResolvedRowCommonProps & { item: ResolvedUntrackedItem; onEdit?: () => void }) {
  return (
    <ResolvedRowShell
      decisionKey={item.key}
      kindLabel={item.candidate.kind === 'cash-withdrawal' ? 'Cash withdrawal' : 'Wallet top-up'}
      decidedAt={item.decidedAt}
      onlySession={onlySession}
      subject={`${formatDisplayDate(item.candidate.event.date)} · ${item.candidate.event.description} · ${formatUnsignedMoney(item.candidate.event.amount)}`}
      result={untrackedResultCopy(item.decision)}
      evidenceText={plural(
        item.candidate.event.evidence.length,
        'source evidence',
        'source evidence',
      )}
      actions={
        <>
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
            disabled={locked || busy}
          >
            Undo
          </button>
        </>
      }
      {...(error ? { error } : {})}
    />
  );
}
