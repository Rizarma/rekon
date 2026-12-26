import type { TransferCandidate } from '../analysis/ownership';
import { formatUnsignedMoney } from '../model';
import { TransferReviewCard } from '../review/TransferReviewCard';
import type { TransferCardAction } from '../review/transferCopy';
import type { TransferOnlyDecision } from '../store';
import { formatDisplayDate, plural } from '../ui/format';
import { orderTransfersForReview, partitionTransfers } from './transferQueue';

export interface TransferDecisionSectionProps {
  candidates: readonly TransferCandidate[];
  selectedTransferId: string | null;
  locked: boolean;
  busyKey: string | null;
  busyAction?: TransferCardAction;
  errors: Record<string, string | undefined>;
  onSelectTransfer: (id: string) => void;
  onDecideTransfer: (candidate: TransferCandidate, decision: TransferOnlyDecision) => void;
  onRequestRemember: (candidate: TransferCandidate) => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

export function TransferDecisionSection({
  candidates,
  selectedTransferId,
  locked,
  busyKey,
  busyAction,
  errors,
  onSelectTransfer,
  onDecideTransfer,
  onRequestRemember,
  onOpenPage,
}: TransferDecisionSectionProps) {
  const partitions = partitionTransfers(candidates);
  const ordered = orderTransfersForReview(candidates);
  const activeTransfer =
    candidates.find((candidate) => candidate.id === selectedTransferId) ?? ordered[0];
  if (!activeTransfer) return null;

  const activeTransferBusy = busyKey === activeTransfer.id;
  const railBusy = locked || Boolean(busyKey);

  const railGroups: Array<{
    key: string;
    label: string;
    dotClass: string;
    items: TransferCandidate[];
  }> = [
    {
      key: 'repeat',
      label: 'Repeat destinations',
      dotClass: 'transfer-rail-dot transfer-rail-dot--repeat',
      items: partitions.repeat,
    },
    {
      key: 'va',
      label: 'Virtual accounts',
      dotClass: 'transfer-rail-dot transfer-rail-dot--va',
      items: partitions.virtualAccount,
    },
    {
      key: 'one-off',
      label: 'One-off transfers',
      dotClass: 'transfer-rail-dot',
      items: partitions.oneOff,
    },
  ];

  const singleCandidate = candidates.length === 1;

  return (
    <section
      className="review-section transfer-review-section"
      aria-labelledby="transfer-section-title"
    >
      {singleCandidate ? (
        <>
          <div className="review-section-head">
            <h2 id="transfer-section-title" tabIndex={-1}>
              Transfers to review
            </h2>
            <span className="review-section-count">{plural(candidates.length, 'candidate')}</span>
          </div>
          <TransferReviewCard
            key={activeTransfer.id}
            candidate={activeTransfer}
            locked={locked}
            busy={activeTransferBusy}
            {...(activeTransferBusy && busyAction ? { busyAction } : {})}
            error={errors[activeTransfer.id] ?? null}
            onMarkOnce={() => onDecideTransfer(activeTransfer, 'internal-once')}
            onRemember={() => onRequestRemember(activeTransfer)}
            onNotInternal={() => onDecideTransfer(activeTransfer, 'not-internal')}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        </>
      ) : (
        <div className="transfer-split">
          <aside className="transfer-rail" aria-label="Transfer queue">
            <div className="transfer-rail-head">
              <h2 id="transfer-section-title" tabIndex={-1}>
                Transfers to review
              </h2>
              <span className="review-section-count">{plural(candidates.length, 'candidate')}</span>
            </div>
            {railGroups.map((group) =>
              group.items.length > 0 ? (
                <div
                  key={group.key}
                  className="transfer-rail-group"
                  role="group"
                  aria-label={group.label}
                >
                  <p className="transfer-rail-label">
                    <span className={group.dotClass} aria-hidden="true" />
                    <span>{group.label}</span>
                    <span className="transfer-rail-count">{group.items.length}</span>
                  </p>
                  <div className="transfer-rail-list">
                    {group.items.map((candidate) => {
                      const isActive = candidate.id === activeTransfer.id;
                      return (
                        <button
                          key={candidate.id}
                          type="button"
                          className={`transfer-rail-item${isActive ? ' is-active' : ''}`}
                          aria-pressed={isActive}
                          disabled={railBusy}
                          onClick={() => onSelectTransfer(candidate.id)}
                        >
                          <span className="transfer-rail-row">
                            <span className="transfer-rail-amount">
                              {formatUnsignedMoney(candidate.event.amount)}
                            </span>
                            <span className="transfer-rail-date">
                              {formatDisplayDate(candidate.event.date)}
                            </span>
                          </span>
                          <span className="transfer-rail-short" title={candidate.destinationLabel}>
                            {candidate.destinationLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null,
            )}
          </aside>
          <TransferReviewCard
            key={activeTransfer.id}
            candidate={activeTransfer}
            locked={locked}
            busy={activeTransferBusy}
            {...(activeTransferBusy && busyAction ? { busyAction } : {})}
            error={errors[activeTransfer.id] ?? null}
            onMarkOnce={() => onDecideTransfer(activeTransfer, 'internal-once')}
            onRemember={() => onRequestRemember(activeTransfer)}
            onNotInternal={() => onDecideTransfer(activeTransfer, 'not-internal')}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        </div>
      )}
    </section>
  );
}
