import type { MatchCandidate } from '../analysis/matching';
import { formatUnsignedMoney } from '../model';
import { formatDisplayDate } from '../ui/format';
import { EvidenceCompare, type ComparePanel } from './EvidenceCompare';

export interface GoPayGojekReviewCardProps {
  candidate: MatchCandidate;
  locked?: boolean;
  busy?: boolean;
  busyAction?: 'confirm' | 'separate';
  error?: string | null;
  onConfirm: () => void;
  onSeparate: () => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

function dateTimeLabel(date: string, time: string | undefined): string {
  return time ? `${formatDisplayDate(date)} · ${time}` : formatDisplayDate(date);
}

function reasonSummary(candidate: MatchCandidate): string {
  const parts: string[] = [];
  if (candidate.reasons.amountSame) parts.push('Same amount');
  if (candidate.reasons.methodSame) parts.push('Same method');
  parts.push(
    candidate.reasons.timeDifferenceMinutes === null
      ? 'Time not available'
      : `Time difference ${candidate.reasons.timeDifferenceMinutes} minutes`,
  );
  parts.push(candidate.reasons.merchantMatched ? 'Merchant matched' : 'Merchant not matched yet');
  return parts.join(' · ');
}

/** Review card for a GoPay-Gojek match that needs confirmation. */
export function GoPayGojekReviewCard({
  candidate,
  locked = false,
  busy = false,
  busyAction,
  error,
  onConfirm,
  onSeparate,
  onOpenPage,
}: GoPayGojekReviewCardProps) {
  const headingId = `match-title-${candidate.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const gopayEvidence = candidate.gopay.evidence[0];
  const gojekEvidence = candidate.gojek.evidence[0];
  if (!gopayEvidence || !gojekEvidence) {
    throw new Error('A match candidate needs GoPay and Gojek evidence.');
  }
  const gopayPanel: ComparePanel = {
    label: 'GoPay · amount source',
    facts: [
      { label: 'Time', value: dateTimeLabel(candidate.gopay.date, candidate.gopay.row.time) },
      { label: 'Description', value: candidate.gopay.description },
      { label: 'Method', value: candidate.gopay.row.paymentMethod ?? 'GoPay' },
      { label: 'Amount', value: formatUnsignedMoney(candidate.amount) },
    ],
    evidence: gopayEvidence,
  };
  const gojekPanel: ComparePanel = {
    label: 'Gojek · details source',
    facts: [
      { label: 'Time', value: dateTimeLabel(candidate.gojek.date, candidate.gojek.row.time) },
      { label: 'Service', value: candidate.gojek.row.service ?? 'Not available' },
      { label: 'Merchant', value: candidate.gojek.description },
      {
        label: 'Order no.',
        value: candidate.gojek.externalIds[0] ?? 'Not available',
      },
      { label: 'Method', value: candidate.gojek.row.paymentMethod ?? 'Not available' },
    ],
    evidence: gojekEvidence,
  };
  const buttonsDisabled = locked || busy;

  return (
    <article
      className="review-card sy-panel"
      aria-labelledby={headingId}
      data-review-key={candidate.id}
    >
      <header className="review-head">
        <div>
          <p className="review-eyebrow sy-eyebrow">GoPay and Gojek match</p>
          <h3 id={headingId}>Is this payment for this order?</h3>
          <p className="review-meta">
            {formatUnsignedMoney(candidate.amount)} · {formatDisplayDate(candidate.date)}
          </p>
        </div>
        <span className="review-warn-badge sy-count-chip">Needs review</span>
      </header>
      <p className="review-description">
        This GoPay payment may relate to this Gojek order. Compare the date, time, amount, and
        merchant.
      </p>
      <EvidenceCompare
        left={gopayPanel}
        right={gojekPanel}
        locked={locked}
        {...(onOpenPage ? { onOpenPage } : {})}
      />
      <p className="match-source-note">Payment amount from GoPay. Order details from Gojek.</p>
      <p className="match-reasons">{reasonSummary(candidate)}</p>
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
      <div className="review-actions">
        <button
          type="button"
          className="sy-btn sy-btn--primary review-primary"
          onClick={onConfirm}
          disabled={buttonsDisabled}
        >
          {busy && busyAction !== 'separate' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            'Confirm match'
          )}
        </button>
        <button type="button" className="sy-btn" onClick={onSeparate} disabled={buttonsDisabled}>
          {busy && busyAction === 'separate' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            'Separate'
          )}
        </button>
      </div>
      <p className="review-footnote">
        If separated, the Gojek order stays an estimate and does not add to Spending.
      </p>
    </article>
  );
}
