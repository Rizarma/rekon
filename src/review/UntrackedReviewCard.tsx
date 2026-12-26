import type { UntrackedCandidate } from '../analysis/ownership';
import type { UntrackedKind } from '../analysis/untracked';
import { formatUnsignedMoney } from '../model';
import type { UntrackedDecision } from '../store';
import { EvidenceChip } from '../ui/Evidence';
import { formatDisplayDate } from '../ui/format';
import { formatRelatedFees } from './relatedFees';

export interface UntrackedReviewCardProps {
  candidate: UntrackedCandidate;
  locked?: boolean;
  busy?: boolean;
  busyAction?: UntrackedDecision;
  editing?: boolean;
  error?: string | null;
  onDecide: (decision: UntrackedDecision) => void;
  onCancelEdit?: () => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

interface UntrackedCardCopy {
  eyebrow: string;
  heading: string;
  decisionNote: string;
  primaryDecision: UntrackedDecision;
  primaryLabel: string;
  primaryHint: string;
}

const UNTRACKED_CARD_COPY: Record<UntrackedKind, UntrackedCardCopy> = {
  'cash-withdrawal': {
    eyebrow: 'Cash withdrawal',
    heading: 'Cash withdrawal or spending?',
    decisionNote:
      'Cash you take out may be spent later, but cash has no statement. Mark it as a withdrawal to track cash on hand.',
    primaryDecision: 'withdrawal',
    primaryLabel: 'Cash withdrawal',
    primaryHint: 'Cash on hand · not Spending',
  },
  'wallet-topup': {
    eyebrow: 'Wallet top-up',
    heading: 'Your own wallet or spending?',
    decisionNote:
      'A top-up to your own wallet is an Internal transfer. Spending is counted when you use the wallet and its statement is imported.',
    primaryDecision: 'internal-once',
    primaryLabel: 'My own wallet',
    primaryHint: 'Internal transfer · not Spending',
  },
};

/** Review card for a cash withdrawal or wallet top-up that still needs a marking. */
export function UntrackedReviewCard({
  candidate,
  locked = false,
  busy = false,
  busyAction,
  editing = false,
  error,
  onDecide,
  onCancelEdit,
  onOpenPage,
}: UntrackedReviewCardProps) {
  const idBase = candidate.id.replace(/[^a-zA-Z0-9_-]/g, '-');
  const headingId = `untracked-title-${idBase}`;
  const primaryHintId = `untracked-primary-hint-${idBase}`;
  const secondaryHintId = `untracked-secondary-hint-${idBase}`;
  const evidence = candidate.event.evidence[0];
  const disabled = locked || busy;
  const copy = UNTRACKED_CARD_COPY[candidate.kind];
  const feeTotalMoney = formatRelatedFees(candidate.event, candidate.relatedFees);

  const saving = (decision: UntrackedDecision) => busy && busyAction === decision;

  return (
    <article
      className="review-card transfer-card untracked-card sy-panel"
      aria-labelledby={headingId}
      data-review-key={candidate.id}
    >
      <div className="transfer-card-canvas">
        <header className="transfer-card-record">
          <div className="transfer-record-top">
            <p className="transfer-group-eyebrow is-untracked">{copy.eyebrow}</p>
            <span className="transfer-import-tag" title="This movement still needs a marking.">
              Undecided
            </span>
          </div>
          <div className="transfer-facts-head">
            <p className="transfer-amount">{formatUnsignedMoney(candidate.event.amount)}</p>
          </div>
          <p className="transfer-date">
            {formatDisplayDate(candidate.event.date)} · From{' '}
            <span className="transfer-source-label">{candidate.sourceLabel}</span>
          </p>
          <p className="transfer-description transfer-description-primary">
            {candidate.event.description || 'Transaction'}
          </p>
          {evidence && (
            <div className="transfer-evidence">
              <EvidenceChip
                evidence={evidence}
                locked={locked}
                {...(onOpenPage ? { onOpenPage } : {})}
              />
            </div>
          )}
          {feeTotalMoney && (
            <p className="transfer-fee-note">
              <strong>Admin fee</strong> {feeTotalMoney} still counts as Spending.
            </p>
          )}
        </header>

        <div className="transfer-card-decision">
          <h3 id={headingId}>{copy.heading}</h3>
          <p className="transfer-decision-note">{copy.decisionNote}</p>
          <div className="transfer-actions" role="group" aria-labelledby={headingId}>
            <div className="transfer-choice">
              <button
                type="button"
                className="sy-btn sy-btn--primary review-primary"
                onClick={() => onDecide(copy.primaryDecision)}
                disabled={disabled}
                aria-describedby={primaryHintId}
              >
                {saving(copy.primaryDecision) ? (
                  <>
                    <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
                  </>
                ) : (
                  copy.primaryLabel
                )}
              </button>
              <span className="transfer-choice-hint" id={primaryHintId}>
                {copy.primaryHint}
              </span>
            </div>
            <div className="transfer-choice">
              <button
                type="button"
                className="sy-btn"
                onClick={() => onDecide('not-internal')}
                disabled={disabled}
                aria-describedby={secondaryHintId}
              >
                {saving('not-internal') ? (
                  <>
                    <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
                  </>
                ) : (
                  'Spending'
                )}
              </button>
              <span className="transfer-choice-hint" id={secondaryHintId}>
                Counts as Spending
              </span>
            </div>
            {editing && (
              <div className="transfer-choice transfer-choice-cancel">
                <button
                  type="button"
                  className="sy-btn sy-btn--ghost"
                  onClick={onCancelEdit}
                  disabled={busy}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
          <p className="transfer-auto-note">
            A matching credit in an imported report classifies this as an Internal transfer
            automatically.
          </p>
        </div>
      </div>

      {error && (
        <div className="review-error transfer-card-error" role="alert">
          {error}
        </div>
      )}
    </article>
  );
}
