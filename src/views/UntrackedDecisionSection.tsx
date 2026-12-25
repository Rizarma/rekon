import type { UntrackedCandidate } from '../analysis/ownership';
import { UntrackedReviewCard } from '../review/UntrackedReviewCard';
import type { UntrackedDecision } from '../store';

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export interface UntrackedDecisionSectionProps {
  candidates: readonly UntrackedCandidate[];
  visibleCount: number;
  locked: boolean;
  busyKey: string | null;
  busyAction?: UntrackedDecision;
  errors: Record<string, string | undefined>;
  onDecide: (key: string, decision: UntrackedDecision) => void;
  onShowMore: () => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

export function UntrackedDecisionSection({
  candidates,
  visibleCount,
  locked,
  busyKey,
  busyAction,
  errors,
  onDecide,
  onShowMore,
  onOpenPage,
}: UntrackedDecisionSectionProps) {
  const visible = candidates.slice(0, visibleCount);
  if (visible.length === 0) return null;
  const remaining = candidates.length - visible.length;

  return (
    <section className="review-section" aria-labelledby="untracked-section-title">
      <div className="review-section-head">
        <h2 id="untracked-section-title">Untracked funds</h2>
        <span className="review-section-count">{plural(candidates.length, 'candidate')}</span>
      </div>
      <div className="review-card-list">
        {visible.map((candidate) => (
          <UntrackedReviewCard
            key={candidate.id}
            candidate={candidate}
            locked={locked}
            busy={busyKey === candidate.id}
            {...(busyKey === candidate.id && busyAction ? { busyAction } : {})}
            error={errors[candidate.id] ?? null}
            onDecide={(decision) => onDecide(candidate.id, decision)}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        ))}
      </div>
      {remaining > 0 && (
        <button type="button" className="sy-btn sy-btn--ghost show-more" onClick={onShowMore}>
          Show {remaining} more candidates
        </button>
      )}
    </section>
  );
}
