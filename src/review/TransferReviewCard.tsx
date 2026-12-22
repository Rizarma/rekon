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
  const headingId = `transfer-title-${candidate.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const rememberReasonId = `remember-reason-${candidate.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const evidence = candidate.event.evidence[0];
  const disabled = locked || busy;
  const rememberDisabled = disabled || !candidate.canRemember;
  const { total: feeMinor, currency: feeCurrency } = feeTotal(candidate);
  const feeTotalMoney =
    feeMinor > 0n && feeMinor <= BigInt(Number.MAX_SAFE_INTEGER)
      ? formatMinor(feeMinor, feeCurrency)
      : null;

  return (
    <article
      className="review-card transfer-card sy-panel"
      aria-labelledby={headingId}
      data-review-key={candidate.id}
    >
      <header className="review-head">
        <div>
          <p className="review-eyebrow sy-eyebrow">Transfer to review</p>
          <h3 id={headingId}>Transfer to your own account?</h3>
          <p className="review-meta">
            {formatUnsignedMoney(candidate.event.amount)} ·{' '}
            {formatDisplayDate(candidate.event.date)}
          </p>
        </div>
        <span className="review-warn-badge sy-count-chip">Needs review</span>
      </header>
      <p className="review-description">
        The destination account statement has not been imported. If this destination is yours, mark
        it as an internal transfer.
      </p>
      <section className="transfer-source-panel" aria-label="Outgoing source">
        <p className="transfer-route">
          <strong>{candidate.sourceLabel}</strong>
          <span aria-hidden="true"> → </span>
          <span>destination: {candidate.destinationLabel} (not imported)</span>
        </p>
        <p className="transfer-description">{candidate.event.description}</p>
        {evidence && (
          <EvidenceChip
            evidence={evidence}
            locked={locked}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        )}
      </section>
      {feeTotalMoney && (
        <div className="transfer-fee-note">
          <strong>Fee info</strong>
          <p>
            The transfer amount does not add to combined Spending. Admin fees still count as
            Spending ({feeTotalMoney}).
          </p>
        </div>
      )}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
      <div className="review-actions transfer-actions">
        <button
          type="button"
          className="sy-btn sy-btn--primary review-primary"
          onClick={onMarkOnce}
          disabled={disabled}
        >
          {busy && busyAction === 'once' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            'Mark once'
          )}
        </button>
        <button
          type="button"
          className="sy-btn"
          onClick={onRemember}
          disabled={rememberDisabled}
          aria-describedby={!candidate.canRemember ? rememberReasonId : undefined}
        >
          {busy && busyAction === 'remember' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            'Remember destination'
          )}
        </button>
        <button type="button" className="sy-btn" onClick={onNotInternal} disabled={disabled}>
          {busy && busyAction === 'not-internal' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            'Not an internal transfer'
          )}
        </button>
        {editing && (
          <button type="button" className="sy-btn" onClick={onCancelEdit} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
      <p className="transfer-help">Mark only this transfer as an internal transfer.</p>
      {candidate.canRemember ? (
        <p className="transfer-help">
          Mark this transfer as an internal transfer and remember the destination as yours in this
          browser.
        </p>
      ) : (
        <p className="transfer-help transfer-help-warn" id={rememberReasonId}>
          The destination account identity cannot be confirmed yet. A similar name alone is not
          enough to remember this account.
        </p>
      )}
    </article>
  );
}
