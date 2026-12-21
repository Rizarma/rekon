import { useRef, useState } from 'react';

import type { EventsAnalysis, ResolvedDedupeDecision } from '../analysis/events';
import type { StorageStatus } from '../Data';
import { formatMoney } from '../model';
import { DuplicateReviewCard } from '../review/DuplicateReviewCard';
import { formatDecisionTime, formatDisplayDate } from '../ui/format';

type ReviewTab = 'pending' | 'resolved';

export interface TinjauanViewProps {
  hasReports: boolean;
  eventsAnalysis: EventsAnalysis;
  storageStatus?: StorageStatus;
  locked?: boolean;
  busyKey?: string | null;
  busyAction?: 'merge' | 'separate';
  errors?: Record<string, string | undefined>;
  initialTab?: ReviewTab;
  onDedupeDecision?: (key: string, decision: 'merge' | 'separate') => void;
  onUndoDedupe?: (key: string) => void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

const DUPLICATE_LIMIT = 10;

function dedupeResultCopy(decision: 'merge' | 'separate'): string {
  return decision === 'merge'
    ? 'Transaksi digabungkan. Semua bukti sumber tersedia.'
    : 'Kedua transaksi tetap terpisah.';
}

function ResolvedDedupeRow({
  item,
  onlySession,
  locked,
  busy,
  error,
  onUndo,
}: {
  item: ResolvedDedupeDecision;
  onlySession: boolean;
  locked: boolean;
  busy: boolean;
  error?: string;
  onUndo?: () => void;
}) {
  const undoDisabled = locked || busy || !item.canUndo;
  return (
    <li className="resolved-item" data-decision-key={item.key}>
      <div className="resolved-head">
        <span className="resolved-kind">Duplikat</span>
        <time className="resolved-time" dateTime={item.decidedAt}>
          {formatDecisionTime(item.decidedAt)}
        </time>
        {onlySession && <span className="session-chip">Hanya sesi ini</span>}
      </div>
      <p className="resolved-subject">
        {formatDisplayDate(item.date)} · {item.description} · {formatMoney(item.amount)}
      </p>
      <p className="resolved-result">{dedupeResultCopy(item.decision)}</p>
      <div className="resolved-meta">
        <span className="resolved-evidence">
          {item.canUndo
            ? `${item.evidenceCount} bukti sumber`
            : `${item.evidenceCount} bukti tersisa`}
        </span>
        <button
          type="button"
          className="btn-ghost resolved-undo"
          onClick={onUndo}
          disabled={undoDisabled}
          title={!item.canUndo ? 'Bukti pembanding sudah tidak tersedia.' : undefined}
        >
          Urungkan
        </button>
      </div>
      {!item.canUndo && <p className="resolved-help">Bukti pembanding sudah tidak tersedia.</p>}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
    </li>
  );
}

/** Rute Tinjauan: antrean keputusan #9 dan riwayat keputusan yang bisa diurungkan. */
export function TinjauanView({
  hasReports,
  eventsAnalysis,
  storageStatus = 'ready',
  locked = false,
  busyKey = null,
  busyAction,
  errors = {},
  initialTab = 'pending',
  onDedupeDecision,
  onUndoDedupe,
  onOpenPage,
}: TinjauanViewProps) {
  const [tab, setTab] = useState<ReviewTab>(initialTab);
  const [visibleDuplicates, setVisibleDuplicates] = useState(DUPLICATE_LIMIT);
  const pendingTabRef = useRef<HTMLButtonElement | null>(null);
  const resolvedTabRef = useRef<HTMLButtonElement | null>(null);

  const pendingCount = eventsAnalysis.candidates.length;
  const resolvedCount = eventsAnalysis.resolved.length;
  const onlySession = storageStatus === 'unavailable';

  const selectTab = (next: ReviewTab): void => {
    setTab(next);
    if (next === 'pending') pendingTabRef.current?.focus();
    else resolvedTabRef.current?.focus();
  };

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      selectTab(tab === 'pending' ? 'resolved' : 'pending');
    }
  };

  const visibleCandidates = eventsAnalysis.candidates.slice(0, visibleDuplicates);
  const remainingCandidates = pendingCount - visibleCandidates.length;

  return (
    <section className="tinjauan-view" aria-labelledby="tinjauan-heading">
      <header className="view-head">
        <p className="eyebrow">Perlu keputusan Anda</p>
        <h1 id="tinjauan-heading" tabIndex={-1}>
          Tinjauan
        </h1>
        <p className="view-lead">Periksa bukti sebelum menggabungkan atau memisahkan transaksi.</p>
        <p className="view-sub">Keputusan tersimpan di browser ini.</p>
      </header>

      {onlySession && (
        <div className="notice notice-warning" role="status">
          <div>
            <strong>Penyimpanan browser tidak tersedia.</strong>
            <p>Keputusan dan koreksi hanya bertahan sampai halaman ditutup.</p>
          </div>
        </div>
      )}

      {!hasReports ? (
        <div className="empty-state">
          <p className="eyebrow">Belum ada data</p>
          <h2>Belum ada laporan untuk ditinjau</h2>
          <p>
            Impor laporan keuangan lebih dulu untuk mulai memeriksa kandidat duplikat, pasangan
            GoPay-Gojek, dan transfer.
          </p>
          <a className="btn-primary empty-action" href="#/laporan">
            Tambah laporan
          </a>
        </div>
      ) : (
        <>
          <div className="review-tabs" role="tablist" aria-label="Status tinjauan">
            <button
              ref={pendingTabRef}
              type="button"
              role="tab"
              id="review-tab-pending"
              className={`review-tab${tab === 'pending' ? ' is-active' : ''}`}
              aria-selected={tab === 'pending'}
              aria-controls="review-panel-pending"
              tabIndex={tab === 'pending' ? 0 : -1}
              onClick={() => setTab('pending')}
              onKeyDown={onTabKeyDown}
            >
              Perlu ditinjau ({pendingCount})
            </button>
            <button
              ref={resolvedTabRef}
              type="button"
              role="tab"
              id="review-tab-resolved"
              className={`review-tab${tab === 'resolved' ? ' is-active' : ''}`}
              aria-selected={tab === 'resolved'}
              aria-controls="review-panel-resolved"
              tabIndex={tab === 'resolved' ? 0 : -1}
              onClick={() => setTab('resolved')}
              onKeyDown={onTabKeyDown}
            >
              Sudah diputuskan ({resolvedCount})
            </button>
          </div>

          {tab === 'pending' ? (
            <div
              className="review-panel"
              id="review-panel-pending"
              role="tabpanel"
              aria-labelledby="review-tab-pending"
            >
              {pendingCount === 0 ? (
                <div className="empty-state empty-state-compact">
                  <span className="empty-check" aria-hidden="true">
                    ✓
                  </span>
                  <h2>Tidak ada yang perlu ditinjau</h2>
                  <p>
                    Semua kandidat duplikat, pasangan GoPay-Gojek, dan transfer keluar sudah
                    diputuskan.
                  </p>
                  <a className="btn-primary empty-action" href="#/laporan">
                    Buka Laporan &amp; data
                  </a>
                </div>
              ) : (
                <>
                  {visibleCandidates.length > 0 && (
                    <section className="review-section" aria-labelledby="duplicate-section-title">
                      <div className="review-section-head">
                        <h2 id="duplicate-section-title">Kemungkinan transaksi yang sama</h2>
                        <span className="review-section-count">{pendingCount} kandidat</span>
                      </div>
                      <div className="review-card-list">
                        {visibleCandidates.map((candidate) => (
                          <DuplicateReviewCard
                            key={candidate.id}
                            candidate={candidate}
                            locked={locked}
                            busy={busyKey === candidate.id}
                            {...(busyKey === candidate.id && busyAction ? { busyAction } : {})}
                            error={errors[candidate.id] ?? null}
                            onMerge={() => onDedupeDecision?.(candidate.id, 'merge')}
                            onSeparate={() => onDedupeDecision?.(candidate.id, 'separate')}
                            {...(onOpenPage ? { onOpenPage } : {})}
                          />
                        ))}
                      </div>
                      {remainingCandidates > 0 && (
                        <button
                          type="button"
                          className="btn-ghost show-more"
                          onClick={() => setVisibleDuplicates((count) => count + DUPLICATE_LIMIT)}
                        >
                          Tampilkan {remainingCandidates} kandidat lainnya
                        </button>
                      )}
                    </section>
                  )}
                </>
              )}
            </div>
          ) : (
            <div
              className="review-panel"
              id="review-panel-resolved"
              role="tabpanel"
              aria-labelledby="review-tab-resolved"
            >
              {resolvedCount === 0 ? (
                <div className="empty-state empty-state-compact">
                  <h2>Belum ada keputusan tersimpan</h2>
                  <p>Keputusan yang Anda simpan akan muncul di sini dan bisa diurungkan.</p>
                </div>
              ) : (
                <section className="review-section" aria-labelledby="resolved-section-title">
                  <div className="review-section-head">
                    <h2 id="resolved-section-title">Sudah diputuskan</h2>
                    <span className="review-section-count">{resolvedCount} keputusan</span>
                  </div>
                  <ul className="resolved-list">
                    {eventsAnalysis.resolved.map((item) => (
                      <ResolvedDedupeRow
                        key={item.key}
                        item={item}
                        onlySession={onlySession}
                        locked={locked}
                        busy={busyKey === item.key}
                        error={errors[item.key]}
                        onUndo={() => onUndoDedupe?.(item.key)}
                      />
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
