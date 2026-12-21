import { useEffect, useRef } from 'react';

import type { FlowLinkVM } from '../analysis/flow';
import { formatMinor } from '../model';
import { EvidenceList } from '../ui/Evidence';
import { formatDisplayDate } from '../ui/format';

export interface FlowDrawerProps {
  link: FlowLinkVM;
  fromLabel: string;
  toLabel: string;
  locked?: boolean;
  onClose: () => void;
  onOpenPage?: (reportKey: string, page: number) => void;
  onOpenReview?: () => void;
}

function periodLabel(link: FlowLinkVM): string {
  if (!link.periodStart) return `${link.transactionCount} transaksi`;
  const start = formatDisplayDate(link.periodStart);
  const end = link.periodEnd ? formatDisplayDate(link.periodEnd) : start;
  const range = start === end ? start : `${start} – ${end}`;
  return `${link.transactionCount} transaksi · ${range}`;
}

/** Panel bukti sumber jalur: transaksi, nama berkas + halaman, dan ketidakpastian Dana bercampur. */
export function FlowDrawer({
  link,
  fromLabel,
  toLabel,
  locked = false,
  onClose,
  onOpenPage,
  onOpenReview,
}: FlowDrawerProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, [link.id]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Saat PdfSourceDialogs terbuka di atas drawer, Esc hanya menutup dialog PDF.
      if (document.querySelector('dialog[open]')) return;
      onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const fundingContext = link.fundingContext ?? [];
  const roleNoteId = `flow-role-${link.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  return (
    <>
      <div className="flow-drawer-backdrop" aria-hidden="true" onClick={onClose} />
      <aside
        className="flow-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="flow-drawer-title"
        aria-describedby={roleNoteId}
      >
        <div className="flow-drawer-head">
          <div>
            <p className="eyebrow">BUKTI SUMBER JALUR</p>
            <h2 id="flow-drawer-title">
              {fromLabel} ke {toLabel}
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="flow-drawer-close"
            aria-label="Tutup detail jalur"
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <div className="flow-drawer-summary">
          <span className="flow-drawer-amount">{formatMinor(link.amountMinor, link.currency)}</span>
          <span className={`flow-kind-chip flow-kind-chip--${link.kind}`}>{link.kindLabel}</span>
          {link.kind === 'internal-transfer' && (
            <span className="flow-drawer-internal-note">⇄ Tidak menambah Pengeluaran</span>
          )}
        </div>
        <p className="flow-drawer-period">{periodLabel(link)}</p>

        <p className="flow-drawer-role" id={roleNoteId}>
          {link.roleNote}
        </p>

        {link.mixedFunding && (
          <div className="flow-uncertainty">
            <span className="flow-uncertainty-icon" aria-hidden="true">
              ?
            </span>
            <div>
              <h3>Dana bercampur</h3>
              <p>{link.uncertaintyNote ?? ''}</p>
              {link.fundingSummary && (
                <p className="flow-uncertainty-context">{link.fundingSummary}</p>
              )}
            </div>
          </div>
        )}

        {!link.mixedFunding && link.uncertaintyNote && (
          <p className="flow-review-note">{link.uncertaintyNote}</p>
        )}

        {fundingContext.length > 0 && (
          <section className="flow-context" aria-labelledby="flow-context-title">
            <h3 id="flow-context-title">Konteks dana masuk</h3>
            <ul className="flow-context-list">
              {fundingContext.slice(0, 5).map((item) => (
                <li key={item.eventId}>
                  <span>
                    {formatDisplayDate(item.date)} · {item.label}
                  </span>
                  <span className="flow-context-amount">
                    +{formatMinor(item.amountMinor, link.currency)}
                  </span>
                </li>
              ))}
            </ul>
            {fundingContext.length > 5 && (
              <p className="flow-context-more">Lihat semua di Daftar jalur</p>
            )}
          </section>
        )}

        <section className="flow-tx-section" aria-labelledby="flow-tx-title">
          <h3 id="flow-tx-title">Transaksi pada jalur ini ({link.transactionCount})</h3>
          <ul className="flow-tx-list">
            {link.transactions.map((tx) => {
              const isInternal = link.kind === 'internal-transfer';
              const amountClass =
                tx.direction === 'in'
                  ? 'nominal-credit'
                  : tx.direction === 'out'
                    ? 'nominal-debit'
                    : 'tx-nominal';
              return (
                <li key={tx.id} className="flow-tx-card">
                  <div className="flow-tx-top">
                    <span className="flow-tx-date">
                      {formatDisplayDate(tx.date)}
                      {tx.time ? ` · ${tx.time}` : ''}
                    </span>
                    <span className={`flow-tx-amount ${amountClass}`}>
                      {tx.direction === 'in' ? '+' : tx.direction === 'out' ? '-' : ''}
                      {formatMinor(tx.amountMinor, tx.currency)}
                    </span>
                  </div>
                  <p className="flow-tx-desc">{tx.description}</p>
                  <div className="flow-tx-tags">
                    {tx.kindLabel && <span className="flow-kind-chip">{tx.kindLabel}</span>}
                    {tx.accountLabel && <span className="flow-tx-account">{tx.accountLabel}</span>}
                  </div>
                  <div className="flow-tx-evidence">
                    <span className="flow-evidence-label">Bukti sumber</span>
                    {isInternal ? (
                      <>
                        <div className="flow-evidence-leg">
                          <span className="flow-evidence-sub">
                            Keluar dari {tx.accountLabel ?? fromLabel}
                          </span>
                          <EvidenceList
                            items={tx.evidence.map((evidence, index) => ({
                              label: `Bukti ${index + 1}`,
                              evidence,
                            }))}
                            locked={locked}
                            {...(onOpenPage ? { onOpenPage } : {})}
                          />
                        </div>
                        {tx.evidenceIncoming && tx.evidenceIncoming.length > 0 && (
                          <div className="flow-evidence-leg">
                            <span className="flow-evidence-sub">
                              Masuk ke {tx.counterpartAccountLabel ?? toLabel}
                            </span>
                            <EvidenceList
                              items={tx.evidenceIncoming.map((evidence, index) => ({
                                label: `Bukti ${index + 1}`,
                                evidence,
                              }))}
                              locked={locked}
                              {...(onOpenPage ? { onOpenPage } : {})}
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <EvidenceList
                          items={tx.evidence.map((evidence, index) => ({
                            label: `Bukti ${index + 1}`,
                            evidence,
                          }))}
                          locked={locked}
                          {...(onOpenPage ? { onOpenPage } : {})}
                        />
                        {tx.evidenceIncoming && tx.evidenceIncoming.length > 0 && (
                          <div className="flow-evidence-leg">
                            <span className="flow-evidence-sub">
                              Sisi {tx.counterpartAccountLabel ?? 'terkait'}
                            </span>
                            <EvidenceList
                              items={tx.evidenceIncoming.map((evidence, index) => ({
                                label: `Bukti ${index + 1}`,
                                evidence,
                              }))}
                              locked={locked}
                              {...(onOpenPage ? { onOpenPage } : {})}
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="flow-drawer-actions">
          {link.kind === 'needs-review' && onOpenReview ? (
            <button type="button" className="btn-ghost" onClick={onOpenReview}>
              Buka transfer di Tinjauan
            </button>
          ) : (
            <button type="button" className="btn-ghost" onClick={onClose}>
              Tutup
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
