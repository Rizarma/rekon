import type { TransferCandidate } from '../analysis/ownership';
import { formatMinor, formatUnsignedMoney } from '../model';
import { EvidenceChip } from '../ui/Evidence';
import { formatDisplayDate } from '../ui/format';

export interface TransferReviewCardProps {
  candidate: TransferCandidate;
  locked?: boolean;
  busy?: boolean;
  busyAction?: 'once' | 'remember' | 'not-internal';
  editing?: boolean;
  error?: string | null;
  onMarkOnce: () => void;
  onRemember: () => void;
  onNotInternal: () => void;
  onCancelEdit?: () => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

function feeTotal(candidate: TransferCandidate) {
  const currency = candidate.event.amount.currency;
  const getMinor = (value: { minor: number; currency: string }): bigint => BigInt(value.minor);
  let total = 0n;
  for (const fee of candidate.relatedFees) {
    total += getMinor({
      minor: Math.abs(fee.amount.minor),
      currency: fee.amount.currency,
    });
  }
  return { total, currency };
}

function normalizeCopy(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toUpperCase();
}

/** Review card for an outgoing transfer whose destination statement has not been imported. */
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
  const descriptionShowsDestination =
    candidate.destinationLabel.length > 0 &&
    normalizeCopy(description).includes(normalizeCopy(candidate.destinationLabel));
  const { total: feeMinor, currency: feeCurrency } = feeTotal(candidate);
  const feeTotalMoney =
    feeMinor > 0n && feeMinor <= BigInt(Number.MAX_SAFE_INTEGER)
      ? formatMinor(feeMinor, feeCurrency)
      : null;
  const rememberPrimary = candidate.canRemember;

  const markOnceChoice = (
    <div className="transfer-choice">
      <button
        type="button"
        className={rememberPrimary ? 'sy-btn' : 'sy-btn sy-btn--primary review-primary'}
        onClick={onMarkOnce}
        disabled={disabled}
        aria-describedby={onceHintId}
      >
        {busy && busyAction === 'once' ? (
          <>
            <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
          </>
        ) : (
          'Mark once'
        )}
      </button>
      <span className="transfer-choice-hint" id={onceHintId}>
        Only this transfer
      </span>
    </div>
  );

  const rememberChoice = (
    <div className="transfer-choice">
      <button
        type="button"
        className={rememberPrimary ? 'sy-btn sy-btn--primary review-primary' : 'sy-btn'}
        onClick={onRemember}
        disabled={rememberDisabled}
        aria-describedby={
          candidate.canRemember ? rememberHintId : `${rememberHintId} ${rememberReasonId}`
        }
      >
        {busy && busyAction === 'remember' ? (
          <>
            <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
          </>
        ) : (
          'Remember destination'
        )}
      </button>
      <span
        className={`transfer-choice-hint${candidate.canRemember ? '' : ' transfer-choice-hint-warn'}`}
        id={rememberHintId}
      >
        {candidate.canRemember ? (
          'Also future transfers'
        ) : (
          <>
            Account not confirmed
            <span className="sr-only" id={rememberReasonId}>
              {' '}
              The destination account identity cannot be confirmed yet. A similar name alone is not
              enough to remember this account.
            </span>
          </>
        )}
      </span>
    </div>
  );

  return (
    <article
      className="review-card transfer-card sy-panel"
      aria-labelledby={headingId}
      data-review-key={candidate.id}
    >
      <div className="transfer-card-canvas">
        <header className="transfer-card-record">
          <p className={`transfer-group-eyebrow${candidate.canRemember ? ' is-repeat' : ''}`}>
            {candidate.canRemember ? 'Repeat destination' : 'One-off transfer'}
          </p>
          <div className="transfer-facts-head">
            <p className="transfer-amount">{formatUnsignedMoney(candidate.event.amount)}</p>
            <span className="transfer-import-tag">Not imported</span>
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
          <h3 id={headingId}>Transfer to your own account?</h3>
          <div className="transfer-actions" role="group" aria-labelledby={headingId}>
            {rememberPrimary ? (
              <>
                {rememberChoice}
                {markOnceChoice}
              </>
            ) : (
              <>
                {markOnceChoice}
                {rememberChoice}
              </>
            )}
            <div className="transfer-choice">
              <button
                type="button"
                className="sy-btn sy-btn--ghost transfer-choice-quiet"
                onClick={onNotInternal}
                disabled={disabled}
                aria-describedby={notHintId}
              >
                {busy && busyAction === 'not-internal' ? (
                  <>
                    <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
                  </>
                ) : (
                  'Not an internal transfer'
                )}
              </button>
              <span className="transfer-choice-hint" id={notHintId}>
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
