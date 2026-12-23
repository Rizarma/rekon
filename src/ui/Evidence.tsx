import { bcaAccountLabel } from '../accountLabel';
import type { EvidenceRef } from '../analysis/events';

export interface EvidenceProps {
  evidence: EvidenceRef;
  label?: string;
  locked?: boolean;
  onOpenPage?: (reportKey: string, page: number) => void;
}

function evidenceMeta(evidence: EvidenceRef): string {
  const bca = bcaAccountLabel({
    provider: evidence.provider,
    variant: evidence.variant ?? '',
    account: evidence.accountLabel,
  });
  return bca ?? [evidence.provider, evidence.accountLabel].filter(Boolean).join(' · ');
}

/** One compact evidence row: file name, account/provider, and Page N buttons. */
export function EvidenceChip({ evidence, label, locked = false, onOpenPage }: EvidenceProps) {
  const meta = evidenceMeta(evidence);
  return (
    <div className="evidence-chip sy-evidence-chip">
      {label && <span className="evidence-label sy-evidence-label">{label}</span>}
      <div className="evidence-main sy-evidence-main">
        <span className="evidence-file sy-evidence-file">{evidence.fileName}</span>
        {meta && <span className="evidence-meta sy-evidence-meta">{meta}</span>}
        <span className="source-page">
          {evidence.pages.length > 0 ? (
            evidence.pages.map((page) => (
              <button
                key={page}
                type="button"
                className="source-page source-page-btn"
                disabled={locked || !onOpenPage}
                aria-label={`Open page ${page} of ${evidence.fileName}`}
                onClick={() => onOpenPage?.(evidence.reportId, page)}
              >
                Page {page}
              </button>
            ))
          ) : (
            <span className="missing">Page unavailable</span>
          )}
        </span>
      </div>
    </div>
  );
}

export interface EvidenceListProps {
  items: { label?: string; evidence: EvidenceRef }[];
  locked?: boolean;
  onOpenPage?: (reportKey: string, page: number) => void;
}

/** Full evidence list for details with more than two items or evidence panels. */
export function EvidenceList({ items, locked = false, onOpenPage }: EvidenceListProps) {
  return (
    <ul className="evidence-list sy-evidence-list">
      {items.map((item) => (
        <li key={item.evidence.id}>
          <EvidenceChip
            evidence={item.evidence}
            {...(item.label ? { label: item.label } : {})}
            locked={locked}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        </li>
      ))}
    </ul>
  );
}
