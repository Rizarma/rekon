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

function panelFor(
  label: string,
  candidate: DuplicateCandidate,
  side: 'left' | 'right',
): ComparePanel {
  const event = candidate[side];
  const evidence = event.evidence[0];
  if (!evidence) {
    throw new Error('Kandidat duplikat membutuhkan bukti sumber.');
  }
  const sourceId = event.externalIds.length > 0 ? event.externalIds.join(', ') : 'Tidak ada';
  return {
    label,
    facts: [
      { label: 'Tanggal', value: formatDisplayDate(event.date) },
      { label: 'Nominal', value: formatUnsignedMoney(event.amount) },
      { label: 'Keterangan', value: event.description },
      { label: 'ID sumber', value: sourceId },
    ],
    evidence,
  };
}

/** Kartu tinjauan satu kandidat duplikat: bandingkan dua bukti lalu gabungkan atau pisahkan. */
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
  const left = panelFor('Bukti 1', candidate, 'left');
  const right = panelFor('Bukti 2', candidate, 'right');
  const extraEvidence = [
    ...candidate.left.evidence.slice(1).map((evidence, index) => ({
      label: `Bukti ${index + 3}`,
      evidence,
    })),
    ...candidate.right.evidence.slice(1).map((evidence, index) => ({
      label: `Bukti ${candidate.left.evidence.length + index + 2}`,
      evidence,
    })),
  ];
  const buttonsDisabled = locked || busy;

  return (
    <article className="review-card" aria-labelledby={headingId} data-review-key={candidate.id}>
      <header className="review-head">
        <div>
          <p className="review-eyebrow">Kemungkinan transaksi yang sama</p>
          <h3 id={headingId}>Apakah ini transaksi yang sama?</h3>
          <p className="review-meta">
            {formatUnsignedMoney(candidate.amount)} · {formatDisplayDate(candidate.date)}
          </p>
        </div>
        <span className="evidence-count">{candidate.evidenceCount} bukti sumber</span>
      </header>
      <p className="review-description">
        Tanggal dan nominalnya sama. Periksa bukti sumber untuk memastikan apakah kedua catatan ini
        berasal dari satu transaksi.
      </p>
      <EvidenceCompare
        left={left}
        right={right}
        locked={locked}
        {...(onOpenPage ? { onOpenPage } : {})}
      />
      {extraEvidence.length > 0 && (
        <details className="more-evidence">
          <summary>+ {candidate.evidenceCount - 2} bukti lain</summary>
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
          className="btn-primary review-primary"
          onClick={onMerge}
          disabled={buttonsDisabled}
        >
          {busy && busyAction !== 'separate' ? (
            <>
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" />{' '}
              Menggabungkan...
            </>
          ) : (
            'Gabungkan'
          )}
        </button>
        <button type="button" className="btn-ghost" onClick={onSeparate} disabled={buttonsDisabled}>
          {busy && busyAction === 'separate' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Tetap terpisah'
          )}
        </button>
      </div>
    </article>
  );
}
