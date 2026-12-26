import { Fragment } from 'react';

import type { TransferCandidate } from '../analysis/ownership';
import { formatUnsignedMoney } from '../model';
import { EvidenceChip } from '../ui/Evidence';
import { formatDisplayDate } from '../ui/format';
import { formatRelatedFees } from './relatedFees';
import { TRANSFER_CARD_COPY, transferCardVariant, type TransferCardAction } from './transferCopy';

export interface TransferReviewCardProps {
  candidate: TransferCandidate;
  locked?: boolean;
  busy?: boolean;
  busyAction?: TransferCardAction;
  editing?: boolean;
  error?: string | null;
  onMarkOnce: () => void;
  onRemember: () => void;
  onNotInternal: () => void;
  onCancelEdit?: () => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

function normalizeCopy(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toUpperCase();
}

/** Review card for an outgoing transfer with no matching incoming credit in imported reports. */
export function TransferReviewCard({
  candidate,
  locked = false,
  busy = false,
  busyAction,
  editing = false,
  error,
  onMarkOnce,
  onRemember,
  onNotInternal,
  onCancelEdit,
  onOpenPage,
}: TransferReviewCardProps) {
  const idBase = candidate.id.replace(/[^a-zA-Z0-9_-]/g, '-');
  const headingId = `transfer-title-${idBase}`;
  const rememberReasonId = `remember-reason-${idBase}`;
  const onceHintId = `once-hint-${idBase}`;
  const rememberHintId = `remember-hint-${idBase}`;
  const notHintId = `not-hint-${idBase}`;
  const evidence = candidate.event.evidence[0];
  const disabled = locked || busy;
  const rememberDisabled = disabled || !candidate.canRemember;
  const description = candidate.event.description;
  const copy = TRANSFER_CARD_COPY[transferCardVariant(candidate)];
  const descriptionShowsDestination =
    candidate.destinationLabel.length > 0 &&
    normalizeCopy(description).includes(normalizeCopy(candidate.destinationLabel));
  const feeTotalMoney = formatRelatedFees(candidate.event, candidate.relatedFees);

  const buttonClass = (action: TransferCardAction, quiet = false): string => {
    if (copy.primaryAction === action) return 'sy-btn sy-btn--primary review-primary';
    return quiet ? 'sy-btn sy-btn--ghost transfer-choice-quiet' : 'sy-btn';
  };

  const saving = (action: TransferCardAction): boolean => busy && busyAction === action;

  const choices: Record<TransferCardAction, ReturnType<typeof Fragment>> = {
    'internal-once': (
      <div className="transfer-choice">
        <button
          type="button"
          className={buttonClass('internal-once')}
          onClick={onMarkOnce}
          disabled={disabled}
          aria-describedby={onceHintId}
        >
          {saving('internal-once') ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            copy.markOnceLabel
          )}
        </button>
        <span className="transfer-choice-hint" id={onceHintId}>
          {copy.markOnceHint}
        </span>
      </div>
    ),
    remember: (
      <div className="transfer-choice">
        <button
          type="button"
          className={buttonClass('remember')}
          onClick={onRemember}
          disabled={rememberDisabled}
          aria-describedby={
            candidate.canRemember ? rememberHintId : `${rememberHintId} ${rememberReasonId}`
          }
        >
          {saving('remember') ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            copy.rememberLabel
          )}
        </button>
        <span
          className={`transfer-choice-hint${candidate.canRemember ? '' : ' transfer-choice-hint-warn'}`}
          id={rememberHintId}
        >
          {candidate.canRemember ? (
            copy.rememberHint
          ) : (
            <>
              Account not confirmed
              <span className="sr-only" id={rememberReasonId}>
                {' '}
                {copy.rememberReason}
              </span>
            </>
          )}
        </span>
      </div>
    ),
    'not-internal': (
      <div className="transfer-choice">
        <button
          type="button"
          className={buttonClass('not-internal', copy.notInternalQuiet)}
          onClick={onNotInternal}
          disabled={disabled}
          aria-describedby={notHintId}
        >
          {saving('not-internal') ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            copy.notInternalLabel
          )}
        </button>
        <span className="transfer-choice-hint" id={notHintId}>
          Counts as Spending
        </span>
      </div>
    ),
  };

  return (
    <article
      className="review-card transfer-card sy-panel"
      aria-labelledby={headingId}
      data-review-key={candidate.id}
    >
      <div className="transfer-card-canvas">
        <header className="transfer-card-record">
          <div className="transfer-record-top">
            <p
              className={['transfer-group-eyebrow', copy.eyebrowModifier].filter(Boolean).join(' ')}
            >
              {copy.eyebrow}
            </p>
            <span
              className="transfer-import-tag"
              title="No matching incoming transfer was found in your imported reports."
            >
              No matching credit
            </span>
          </div>
          <div className="transfer-facts-head">
            <p className="transfer-amount">{formatUnsignedMoney(candidate.event.amount)}</p>
          </div>
          {descriptionShowsDestination ? (
            <>
              <p className="transfer-date">
                {formatDisplayDate(candidate.event.date)} · From{' '}
                <span className="transfer-source-label">{candidate.sourceLabel}</span>
              </p>
              <p className="transfer-description transfer-description-primary">{description}</p>
            </>
          ) : (
            <>
              <p className="transfer-date">{formatDisplayDate(candidate.event.date)}</p>
              <p className="transfer-route">
                <span className="transfer-route-source">{candidate.sourceLabel}</span>
                <span className="transfer-route-arrow" aria-hidden="true">
                  →
                </span>
                <span className="transfer-route-destination">{candidate.destinationLabel}</span>
              </p>
              <p className="transfer-description">{description}</p>
            </>
          )}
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
          {copy.decisionNote && <p className="transfer-decision-note">{copy.decisionNote}</p>}
          <div className="transfer-actions" role="group" aria-labelledby={headingId}>
            {copy.actionOrder.map((action) => (
              <Fragment key={action}>{choices[action]}</Fragment>
            ))}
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
