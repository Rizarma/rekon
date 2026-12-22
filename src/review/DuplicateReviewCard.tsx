import type { DuplicateCandidate } from '../analysis/events';
import { formatUnsignedMoney } from '../model';
import { EvidenceList } from '../ui/Evidence';
import { formatDisplayDate } from '../ui/format';
import { EvidenceCompare, type ComparePanel } from './EvidenceCompare';

export interface DuplicateReviewCardProps {
  candidate: DuplicateCandidate;
  locked?: boolean;
  busy?: boolean;
  busyAction?: 'merge' | 'separate';
  error?: string | null;
  onMerge: () => void;
  onSeparate: () => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function panelFor(
  label: string,
  candidate: DuplicateCandidate,
  side: 'left' | 'right',
): ComparePanel {
  const event = candidate[side];
  const evidence = event.evidence[0];
  if (!evidence) {
    throw new Error('A duplicate candidate needs source evidence.');
  }
  const sourceId = event.externalIds.length > 0 ? event.externalIds.join(', ') : 'None';
  return {
    label,
    facts: [
      { label: 'Date', value: formatDisplayDate(event.date) },
      { label: 'Amount', value: formatUnsignedMoney(event.amount) },
      { label: 'Description', value: event.description },
      { label: 'Source ID', value: sourceId },
    ],
    evidence,
  };
}

/** Review card for one duplicate candidate: compare two sources, then merge or keep separate. */
export function DuplicateReviewCard({
  candidate,
  locked = false,
  busy = false,
  busyAction,
  error,
  onMerge,
  onSeparate,
  onOpenPage,
}: DuplicateReviewCardProps) {
  const headingId = `duplicate-title-${candidate.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const left = panelFor('Evidence 1', candidate, 'left');
  const right = panelFor('Evidence 2', candidate, 'right');
  const extraEvidence = [
    ...candidate.left.evidence.slice(1).map((evidence, index) => ({
      label: `Evidence ${index + 3}`,
      evidence,
    })),
    ...candidate.right.evidence.slice(1).map((evidence, index) => ({
      label: `Evidence ${candidate.left.evidence.length + index + 2}`,
      evidence,
    })),
  ];
  const buttonsDisabled = locked || busy;

  return (
    <article
      className="review-card sy-panel"
      aria-labelledby={headingId}
      data-review-key={candidate.id}
    >
      <header className="review-head">
        <div>
          <p className="review-eyebrow sy-eyebrow">Possible duplicate transaction</p>
          <h3 id={headingId}>Is this the same transaction?</h3>
          <p className="review-meta">
            {formatUnsignedMoney(candidate.amount)} · {formatDisplayDate(candidate.date)}
          </p>
        </div>
        <span className="evidence-count sy-count-chip">
          {plural(candidate.evidenceCount, 'source evidence', 'source evidence')}
        </span>
      </header>
      <p className="review-description">
        The date and amount match. Check the source evidence to confirm both records come from one
        transaction.
      </p>
      <EvidenceCompare
        left={left}
        right={right}
        locked={locked}
        {...(onOpenPage ? { onOpenPage } : {})}
      />
      {extraEvidence.length > 0 && (
        <details className="more-evidence">
          <summary>+ {candidate.evidenceCount - 2} more evidence</summary>
          <EvidenceList
            items={extraEvidence}
            locked={locked}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        </details>
      )}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
      <div className="review-actions">
        <button
          type="button"
          className="sy-btn sy-btn--primary review-primary"
          onClick={onMerge}
          disabled={buttonsDisabled}
        >
          {busy && busyAction !== 'separate' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Merging...
            </>
          ) : (
            'Merge'
          )}
        </button>
        <button type="button" className="sy-btn" onClick={onSeparate} disabled={buttonsDisabled}>
          {busy && busyAction === 'separate' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            'Keep separate'
          )}
        </button>
      </div>
    </article>
  );
}
