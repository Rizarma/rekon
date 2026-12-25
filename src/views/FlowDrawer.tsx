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

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function periodLabel(link: FlowLinkVM): string {
  if (!link.periodStart) return plural(link.transactionCount, 'transaction');
  const start = formatDisplayDate(link.periodStart);
  const end = link.periodEnd ? formatDisplayDate(link.periodEnd) : start;
  const range = start === end ? start : `${start} – ${end}`;
  return `${plural(link.transactionCount, 'transaction')} · ${range}`;
}

/** Source evidence panel for a path: transactions, file/page links, and Mixed funding uncertainty. */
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
      // When PdfSourceDialogs is open above the drawer, Esc only closes the PDF dialog.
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
        className="flow-drawer sy-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="flow-drawer-title"
        aria-describedby={roleNoteId}
      >
        <div className="flow-drawer-head">
          <div>
            <p className="eyebrow sy-eyebrow">PATH EVIDENCE</p>
            <h2 id="flow-drawer-title">
              {fromLabel} to {toLabel}
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="flow-drawer-close sy-icon-btn"
            aria-label="Close path details"
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <div className="flow-drawer-summary">
          <span className="flow-drawer-amount">{formatMinor(link.amountMinor, link.currency)}</span>
          <span className={`flow-kind-chip flow-kind-chip--${link.kind}`}>{link.kindLabel}</span>
          {link.kind === 'internal-transfer' && (
            <span className="flow-drawer-internal-note">⇄ Does not add to Spending</span>
          )}
          {link.kind === 'withdrawal' && (
            <span className="flow-drawer-internal-note">Not counted in Spending</span>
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
              <h3>Mixed funding</h3>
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
            <h3 id="flow-context-title">Funding context</h3>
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
            {fundingContext.length > 5 && <p className="flow-context-more">See all in Paths</p>}
          </section>
        )}

        <section className="flow-tx-section" aria-labelledby="flow-tx-title">
          <h3 id="flow-tx-title">Transactions on this path ({link.transactionCount})</h3>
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
                <li key={tx.id} className="flow-tx-card sy-panel">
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
                    <span className="flow-evidence-label">Source evidence</span>
                    {isInternal ? (
                      <>
                        <div className="flow-evidence-leg">
                          <span className="flow-evidence-sub">
                            Outgoing from {tx.accountLabel ?? fromLabel}
                          </span>
                          <EvidenceList
                            items={tx.evidence.map((evidence, index) => ({
                              label: `Evidence ${index + 1}`,
                              evidence,
                            }))}
                            locked={locked}
                            {...(onOpenPage ? { onOpenPage } : {})}
                          />
                        </div>
                        {tx.evidenceIncoming && tx.evidenceIncoming.length > 0 && (
                          <div className="flow-evidence-leg">
                            <span className="flow-evidence-sub">
                              Incoming to {tx.counterpartAccountLabel ?? toLabel}
                            </span>
                            <EvidenceList
                              items={tx.evidenceIncoming.map((evidence, index) => ({
                                label: `Evidence ${index + 1}`,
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
                            label: `Evidence ${index + 1}`,
                            evidence,
                          }))}
                          locked={locked}
                          {...(onOpenPage ? { onOpenPage } : {})}
                        />
                        {tx.evidenceIncoming && tx.evidenceIncoming.length > 0 && (
                          <div className="flow-evidence-leg">
                            <span className="flow-evidence-sub">
                              Related side {tx.counterpartAccountLabel ?? ''}
                            </span>
                            <EvidenceList
                              items={tx.evidenceIncoming.map((evidence, index) => ({
                                label: `Evidence ${index + 1}`,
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
            <button type="button" className="sy-btn sy-btn--primary" onClick={onOpenReview}>
              Open transfer in Transactions
            </button>
          ) : (
            <button type="button" className="sy-btn" onClick={onClose}>
              Close
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
