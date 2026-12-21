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
  if (candidate.reasons.amountSame) parts.push('Nominal sama');
  if (candidate.reasons.methodSame) parts.push('Metode sama');
  parts.push(
    candidate.reasons.timeDifferenceMinutes === null
      ? 'Waktu tidak tersedia'
      : `Selisih waktu ${candidate.reasons.timeDifferenceMinutes} menit`,
  );
  parts.push(candidate.reasons.merchantMatched ? 'Merchant cocok' : 'Merchant belum cocok');
  return parts.join(' · ');
}

/** Kartu tinjauan pasangan meragukan GoPay-Gojek. */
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
    throw new Error('Kandidat pencocokan membutuhkan bukti GoPay dan Gojek.');
  }
  const gopayPanel: ComparePanel = {
    label: 'GoPay · sumber nominal',
    facts: [
      { label: 'Waktu', value: dateTimeLabel(candidate.gopay.date, candidate.gopay.row.time) },
      { label: 'Keterangan', value: candidate.gopay.description },
      { label: 'Metode', value: candidate.gopay.row.paymentMethod ?? 'GoPay' },
      { label: 'Nominal', value: formatUnsignedMoney(candidate.amount) },
    ],
    evidence: gopayEvidence,
  };
  const gojekPanel: ComparePanel = {
    label: 'Gojek · sumber rincian',
    facts: [
      { label: 'Waktu', value: dateTimeLabel(candidate.gojek.date, candidate.gojek.row.time) },
      { label: 'Layanan', value: candidate.gojek.row.service ?? 'Tidak tersedia' },
      { label: 'Merchant', value: candidate.gojek.description },
      {
        label: 'No. pesanan',
        value: candidate.gojek.externalIds[0] ?? 'Tidak tersedia',
      },
      { label: 'Metode', value: candidate.gojek.row.paymentMethod ?? 'Tidak tersedia' },
    ],
    evidence: gojekEvidence,
  };
  const buttonsDisabled = locked || busy;

  return (
    <article className="review-card" aria-labelledby={headingId} data-review-key={candidate.id}>
      <header className="review-head">
        <div>
          <p className="review-eyebrow">Pencocokan GoPay dan Gojek</p>
          <h3 id={headingId}>Apakah pembayaran ini untuk pesanan ini?</h3>
          <p className="review-meta">
            {formatUnsignedMoney(candidate.amount)} · {formatDisplayDate(candidate.date)}
          </p>
        </div>
        <span className="evidence-count">Perlu ditinjau</span>
      </header>
      <p className="review-description">
        Pembayaran GoPay ini mungkin terkait dengan pesanan Gojek ini. Bandingkan tanggal, jam,
        nominal, dan merchant yang tercantum.
      </p>
      <EvidenceCompare
        left={gopayPanel}
        right={gojekPanel}
        locked={locked}
        {...(onOpenPage ? { onOpenPage } : {})}
      />
      <p className="match-source-note">
        Nominal pembayaran dari GoPay. Rincian pesanan dari Gojek.
      </p>
      <p className="match-reasons">{reasonSummary(candidate)}</p>
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
      <div className="review-actions">
        <button
          type="button"
          className="btn-primary review-primary"
          onClick={onConfirm}
          disabled={buttonsDisabled}
        >
          {busy && busyAction !== 'separate' ? (
            <>
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Konfirmasi pasangan'
          )}
        </button>
        <button type="button" className="btn-ghost" onClick={onSeparate} disabled={buttonsDisabled}>
          {busy && busyAction === 'separate' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Pisahkan'
          )}
        </button>
      </div>
      <p className="review-footnote">
        Bila dipisahkan, pesanan Gojek tetap perkiraan dan tidak menambah Pengeluaran.
      </p>
    </article>
  );
}
