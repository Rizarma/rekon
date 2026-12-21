import type { TransferCandidate } from '../analysis/ownership';
import { formatMinor, formatUnsignedMoney } from '../model';
import { EvidenceChip } from '../ui/Evidence';
import { formatDisplayDate } from '../ui/format';

export interface TransferReviewCardProps {
  candidate: TransferCandidate;
  locked?: boolean;
  busy?: boolean;
  busyAction?: 'once' | 'remember' | 'not-internal';
  editing?: boolean;
  error?: string | null;
  onMarkOnce: () => void;
  onRemember: () => void;
  onNotInternal: () => void;
  onCancelEdit?: () => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

function feeTotal(candidate: TransferCandidate) {
  const currency = candidate.event.amount.currency;
  const getMinor = (value: { minor: number; currency: string }): bigint => BigInt(value.minor);
  let total = 0n;
  for (const fee of candidate.relatedFees) {
    total += getMinor({
      minor: Math.abs(fee.amount.minor),
      currency: fee.amount.currency,
    });
  }
  return { total, currency };
}

/** Kartu tinjauan transfer keluar yang rekening tujuannya belum diimpor. */
export function TransferReviewCard({
  candidate,
  locked = false,
  busy = false,
  busyAction,
  editing = false,
  error,
  onMarkOnce,
  onRemember,
  onNotInternal,
  onCancelEdit,
  onOpenPage,
}: TransferReviewCardProps) {
  const headingId = `transfer-title-${candidate.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const rememberReasonId = `remember-reason-${candidate.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const evidence = candidate.event.evidence[0];
  const disabled = locked || busy;
  const rememberDisabled = disabled || !candidate.canRemember;
  const { total: feeMinor, currency: feeCurrency } = feeTotal(candidate);
  const feeTotalMoney =
    feeMinor > 0n && feeMinor <= BigInt(Number.MAX_SAFE_INTEGER)
      ? formatMinor(feeMinor, feeCurrency)
      : null;

  return (
    <article
      className="review-card transfer-card"
      aria-labelledby={headingId}
      data-review-key={candidate.id}
    >
      <header className="review-head">
        <div>
          <p className="review-eyebrow">Transfer yang perlu ditinjau</p>
          <h3 id={headingId}>Transfer ke rekening sendiri?</h3>
          <p className="review-meta">
            {formatUnsignedMoney(candidate.event.amount)} ·{' '}
            {formatDisplayDate(candidate.event.date)}
          </p>
        </div>
        <span className="review-warn-badge">Perlu ditinjau</span>
      </header>
      <p className="review-description">
        Laporan rekening tujuan belum diimpor. Jika tujuan transfer ini milik Anda, tandai sebagai
        Transfer internal.
      </p>
      <section className="transfer-source-panel" aria-label="Sumber keluar">
        <p className="transfer-route">
          <strong>{candidate.sourceLabel}</strong>
          <span aria-hidden="true"> → </span>
          <span>tujuan: {candidate.destinationLabel} (belum diimpor)</span>
        </p>
        <p className="transfer-description">{candidate.event.description}</p>
        {evidence && (
          <EvidenceChip
            evidence={evidence}
            locked={locked}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        )}
      </section>
      {feeTotalMoney && (
        <div className="transfer-fee-note">
          <strong>Info biaya</strong>
          <p>
            Nominal transfer tidak menambah Pengeluaran gabungan. Biaya admin tetap dihitung sebagai
            Pengeluaran ({feeTotalMoney}).
          </p>
        </div>
      )}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
      <div className="review-actions transfer-actions">
        <button
          type="button"
          className="btn-primary review-primary"
          onClick={onMarkOnce}
          disabled={disabled}
        >
          {busy && busyAction === 'once' ? (
            <>
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Tandai sekali'
          )}
        </button>
        <button
          type="button"
          className="btn-ghost"
          onClick={onRemember}
          disabled={rememberDisabled}
          aria-describedby={!candidate.canRemember ? rememberReasonId : undefined}
        >
          {busy && busyAction === 'remember' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Ingat rekening tujuan'
          )}
        </button>
        <button type="button" className="btn-ghost" onClick={onNotInternal} disabled={disabled}>
          {busy && busyAction === 'not-internal' ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Bukan transfer internal'
          )}
        </button>
        {editing && (
          <button type="button" className="btn-ghost" onClick={onCancelEdit} disabled={busy}>
            Batal
          </button>
        )}
      </div>
      <p className="transfer-help">Tandai transfer ini saja sebagai Transfer internal.</p>
      {candidate.canRemember ? (
        <p className="transfer-help">
          Tandai transfer ini sebagai Transfer internal dan ingat rekening tujuan sebagai milik Anda
          di browser ini.
        </p>
      ) : (
        <p className="transfer-help transfer-help-warn" id={rememberReasonId}>
          Identitas rekening tujuan belum bisa dipastikan. Kemiripan nama saja belum cukup untuk
          mengingat rekening ini.
        </p>
      )}
    </article>
  );
}
