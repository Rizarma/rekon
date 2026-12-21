import type { EvidenceRef } from '../analysis/events';

export interface EvidenceProps {
  evidence: EvidenceRef;
  label?: string;
  locked?: boolean;
  onOpenPage?: (reportKey: string, page: number) => void;
}

function evidenceMeta(evidence: EvidenceRef): string {
  return [evidence.provider, evidence.accountLabel].filter(Boolean).join(' · ');
}

/** Satu baris bukti ringkas: nama berkas, rekening/penyedia, dan tombol Halaman N. */
export function EvidenceChip({ evidence, label, locked = false, onOpenPage }: EvidenceProps) {
  const meta = evidenceMeta(evidence);
  return (
    <div className="evidence-chip">
      {label && <span className="evidence-label">{label}</span>}
      <div className="evidence-main">
        <span className="evidence-file">{evidence.fileName}</span>
        {meta && <span className="evidence-meta">{meta}</span>}
        <span className="source-page">
          {evidence.pages.length > 0 ? (
            evidence.pages.map((page) => (
              <button
                key={page}
                type="button"
                className="source-page source-page-btn"
                disabled={locked || !onOpenPage}
                aria-label={`Buka halaman ${page} dari ${evidence.fileName}`}
                onClick={() => onOpenPage?.(evidence.reportId, page)}
              >
                Halaman {page}
              </button>
            ))
          ) : (
            <span className="missing">Halaman tidak tersedia</span>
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

/** Daftar bukti penuh untuk detail lebih dari dua bukti atau panel bukti. */
export function EvidenceList({ items, locked = false, onOpenPage }: EvidenceListProps) {
  return (
    <ul className="evidence-list">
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
