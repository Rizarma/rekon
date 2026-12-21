import type { EvidenceRef } from '../analysis/events';
import { EvidenceChip } from '../ui/Evidence';

interface CompareFact {
  label: string;
  value: string;
}

export interface ComparePanel {
  label: string;
  facts: CompareFact[];
  evidence: EvidenceRef;
}

export interface EvidenceCompareProps {
  left: ComparePanel;
  right: ComparePanel;
  locked?: boolean;
  onOpenPage?: (reportKey: string, page: number) => void;
}

/** Dua panel bukti berdampingan; perbedaan keterangan/ID ditampilkan apa adanya. */
export function EvidenceCompare({ left, right, locked = false, onOpenPage }: EvidenceCompareProps) {
  const panels = [left, right];
  return (
    <div className="evidence-compare">
      {panels.map((panel) => (
        <section className="compare-panel" key={panel.label} aria-label={panel.label}>
          <h4 className="compare-label">{panel.label}</h4>
          <dl className="compare-facts">
            {panel.facts.map((fact) => (
              <div className="compare-fact" key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
          <EvidenceChip
            evidence={panel.evidence}
            locked={locked}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        </section>
      ))}
    </div>
  );
}
