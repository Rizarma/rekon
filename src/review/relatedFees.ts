import type { CanonicalEvent } from '../analysis/events';
import { formatMinor } from '../model';

/** Formats the combined admin-fee total for a transfer or untracked candidate, or null if none. */
export function formatRelatedFees(
  event: CanonicalEvent,
  relatedFees: readonly CanonicalEvent[],
): string | null {
  let total = 0n;
  for (const fee of relatedFees) {
    total += BigInt(Math.abs(fee.amount.minor));
  }
  if (total <= 0n || total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return formatMinor(total, event.amount.currency);
}
