import type { TransferCandidate } from '../analysis/ownership';
import { transferCardVariant } from '../review/transferCopy';

interface TransferPartitions {
  repeat: TransferCandidate[];
  virtualAccount: TransferCandidate[];
  oneOff: TransferCandidate[];
}

export function partitionTransfers(candidates: readonly TransferCandidate[]): TransferPartitions {
  const repeat: TransferCandidate[] = [];
  const virtualAccount: TransferCandidate[] = [];
  const oneOff: TransferCandidate[] = [];
  for (const candidate of candidates) {
    const variant = transferCardVariant(candidate);
    if (variant === 'virtual-account') virtualAccount.push(candidate);
    else if (variant === 'repeat') repeat.push(candidate);
    else oneOff.push(candidate);
  }
  return { repeat, virtualAccount, oneOff };
}

export function orderTransfersForReview(
  candidates: readonly TransferCandidate[],
): TransferCandidate[] {
  const { repeat, virtualAccount, oneOff } = partitionTransfers(candidates);
  return [...repeat, ...virtualAccount, ...oneOff];
}

export function nextTransferIdAfterRemoval(
  candidates: readonly TransferCandidate[],
  removedId: string,
  excludeDestinationKey?: string,
): string | null {
  const ordered = orderTransfersForReview(candidates);
  const position = ordered.findIndex((candidate) => candidate.id === removedId);
  const remaining = ordered.filter(
    (candidate) => candidate.id !== removedId && candidate.destinationKey !== excludeDestinationKey,
  );
  if (remaining.length === 0) return null;
  if (position < 0) return remaining[0]?.id ?? null;
  return remaining[Math.min(position, remaining.length - 1)]?.id ?? null;
}
