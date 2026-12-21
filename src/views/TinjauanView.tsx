import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import type { EventsAnalysis, ResolvedDedupeDecision } from '../analysis/events';
import type { MatchingAnalysis, ResolvedMatchDecision } from '../analysis/matching';
import type {
  OwnershipAnalysis,
  ResolvedTransferItem,
  TransferCandidate,
} from '../analysis/ownership';
import type { StorageStatus } from '../Data';
import { RememberAccountDialog } from '../dialogs/RememberAccountDialog';
import { formatUnsignedMoney } from '../model';
import { DuplicateReviewCard } from '../review/DuplicateReviewCard';
import { GoPayGojekReviewCard } from '../review/GoPayGojekReviewCard';
import { TransferReviewCard } from '../review/TransferReviewCard';
import type { TransferDecision } from '../store';
import { formatDecisionTime, formatDisplayDate } from '../ui/format';

type ReviewTab = 'pending' | 'resolved';
type ReviewBusyAction = 'merge' | 'separate' | 'confirm' | 'once' | 'remember' | 'not-internal';

const EMPTY_MATCHING: MatchingAnalysis = {
  matchedPairs: [],
  candidates: [],
  resolved: [],
  estimates: [],
  orphanDecisionKeys: [],
};

const EMPTY_OWNERSHIP: OwnershipAnalysis = {
  classifications: {},
  transfers: [],
  candidates: [],
  resolved: [],
  untracked: [],
  internalTransfers: [],
  pairs: [],
  rememberedAccounts: [],
  orphanDecisionKeys: [],
};

export interface TinjauanViewProps {
  hasReports: boolean;
  eventsAnalysis: EventsAnalysis;
  matchingAnalysis?: MatchingAnalysis;
  ownershipAnalysis?: OwnershipAnalysis;
  storageStatus?: StorageStatus;
  locked?: boolean;
  busyKey?: string | null;
  busyAction?: ReviewBusyAction;
  errors?: Record<string, string | undefined>;
  initialTab?: ReviewTab;
  initialFocusSection?: 'transfer';
  onDedupeDecision?: (key: string, decision: 'merge' | 'separate') => void;
  onUndoDedupe?: (key: string) => void;
  onMatchDecision?: (key: string, decision: 'confirmed' | 'separated') => void;
  onUndoMatch?: (key: string) => void;
  onTransferDecision?: (
    key: string,
    decision: TransferDecision,
  ) => Promise<boolean | void> | boolean | void;
  onUndoTransfer?: (key: string) => Promise<boolean | void> | boolean | void;
  onRememberTransfer?: (candidate: TransferCandidate) => Promise<boolean | void> | boolean | void;
  onOpenPage?: (reportKey: string, page: number) => void;
}

const CANDIDATE_LIMIT = 10;

function dedupeResultCopy(decision: 'merge' | 'separate'): string {
  return decision === 'merge'
    ? 'Transaksi digabungkan. Semua bukti sumber tersedia.'
    : 'Kedua transaksi tetap terpisah.';
}

function matchSubject(item: ResolvedMatchDecision): string {
  const service = item.candidate.gojek.row.service;
  const merchant = item.candidate.gojek.description;
  const detail = service ? `${service} · ${merchant}` : merchant;
  return `${formatDisplayDate(item.candidate.date)} · ${detail} · ${formatUnsignedMoney(item.candidate.amount)}`;
}

function matchResultCopy(decision: 'confirmed' | 'separated'): string {
  return decision === 'confirmed'
    ? 'Pembayaran dan pesanan sudah dicocokkan. Pengeluaran dihitung sekali.'
    : 'Pembayaran dan pesanan sudah dipisahkan.';
}

function transferResultCopy(decision: ResolvedTransferItem['decision']): string {
  if (decision === 'internal-once') return 'Transfer internal sekali';
  if (decision === 'internal-remembered') return 'Transfer internal · rekening diingat';
  return 'Bukan transfer internal';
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
        {formatDisplayDate(item.date)} · {item.description} · {formatUnsignedMoney(item.amount)}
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

function ResolvedMatchRow({
  item,
  onlySession,
  locked,
  busy,
  error,
  onUndo,
}: {
  item: ResolvedMatchDecision;
  onlySession: boolean;
  locked: boolean;
  busy: boolean;
  error?: string;
  onUndo?: () => void;
}) {
  const undoDisabled = locked || busy || !item.canUndo;
  const evidenceCount = item.candidate.gopay.evidence.length + item.candidate.gojek.evidence.length;
  return (
    <li className="resolved-item" data-decision-key={item.key}>
      <div className="resolved-head">
        <span className="resolved-kind">GoPay-Gojek</span>
        <time className="resolved-time" dateTime={item.decidedAt}>
          {formatDecisionTime(item.decidedAt)}
        </time>
        {onlySession && <span className="session-chip">Hanya sesi ini</span>}
      </div>
      <p className="resolved-subject">{matchSubject(item)}</p>
      <p className="resolved-result">{matchResultCopy(item.decision)}</p>
      <div className="resolved-meta">
        <span className="resolved-evidence">
          {item.canUndo ? `${evidenceCount} bukti sumber` : `${evidenceCount} bukti tersisa`}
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

function ResolvedTransferRow({
  item,
  onlySession,
  locked,
  busy,
  error,
  onUndo,
  onEdit,
}: {
  item: ResolvedTransferItem;
  onlySession: boolean;
  locked: boolean;
  busy: boolean;
  error?: string;
  onUndo?: () => void;
  onEdit?: () => void;
}) {
  const internal = item.decision !== 'not-internal';
  const undoDisabled = locked || busy || !item.canUndo;
  return (
    <li className="resolved-item" data-decision-key={item.key}>
      <div className="resolved-head">
        <span className="resolved-kind">{internal ? 'Transfer internal' : 'Transfer'}</span>
        <time className="resolved-time" dateTime={item.decidedAt}>
          {formatDecisionTime(item.decidedAt)}
        </time>
        {onlySession && <span className="session-chip">Hanya sesi ini</span>}
      </div>
      <p className="resolved-subject">
        {formatDisplayDate(item.candidate.event.date)} · {item.candidate.event.description} ·{' '}
        {formatUnsignedMoney(item.candidate.event.amount)}
      </p>
      <p className="resolved-result">{transferResultCopy(item.decision)}</p>
      <div className="resolved-meta">
        <span className="resolved-evidence">
          {item.candidate.event.evidence.length} bukti sumber
        </span>
        <button
          type="button"
          className="btn-ghost resolved-undo"
          onClick={onEdit}
          disabled={locked || busy}
        >
          Ubah penandaan
        </button>
        <button
          type="button"
          className="btn-ghost resolved-undo"
          onClick={onUndo}
          disabled={undoDisabled}
          title={
            !item.canUndo
              ? 'Ikuti aturan rekening diingat. Lupakan rekening tujuan di Laporan & data untuk mengembalikannya ke Tinjauan.'
              : undefined
          }
        >
          Urungkan
        </button>
      </div>
      {!item.canUndo && (
        <p className="resolved-help">
          Transfer ini mengikuti aturan rekening yang diingat. Lupakan rekening tujuan di Laporan
          &amp; data untuk mengembalikannya ke Tinjauan.
        </p>
      )}
      {error && (
        <div className="review-error" role="alert">
          {error}
        </div>
      )}
    </li>
  );
}

/** Rute Tinjauan: antrean keputusan #9/#10/#11 dan riwayat yang bisa diurungkan. */
export function TinjauanView({
  hasReports,
  eventsAnalysis,
  matchingAnalysis = EMPTY_MATCHING,
  ownershipAnalysis = EMPTY_OWNERSHIP,
  storageStatus = 'ready',
  locked = false,
  busyKey = null,
  busyAction,
  errors = {},
  initialTab = 'pending',
  initialFocusSection,
  onDedupeDecision,
  onUndoDedupe,
  onMatchDecision,
  onUndoMatch,
  onTransferDecision,
  onUndoTransfer,
  onRememberTransfer,
  onOpenPage,
}: TinjauanViewProps) {
  const [tab, setTab] = useState<ReviewTab>(initialTab);
  const [visibleDuplicates, setVisibleDuplicates] = useState(CANDIDATE_LIMIT);
  const [visibleMatches, setVisibleMatches] = useState(CANDIDATE_LIMIT);
  const [visibleTransfers, setVisibleTransfers] = useState(CANDIDATE_LIMIT);
  const [rememberTarget, setRememberTarget] = useState<TransferCandidate | null>(null);
  const [rememberBusy, setRememberBusy] = useState(false);
  const [rememberError, setRememberError] = useState<string | null>(null);
  const [editingTransferKey, setEditingTransferKey] = useState<string | null>(null);
  const pendingTabRef = useRef<HTMLButtonElement | null>(null);
  const resolvedTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (initialFocusSection !== 'transfer') return;
    const heading = document.getElementById('transfer-section-title');
    if (!heading) return;
    heading.scrollIntoView({ block: 'start' });
    heading.focus();
    // Hanya pada pemasangan awal saat datang dari Peta aliran dana.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const duplicateCount = eventsAnalysis.candidates.length;
  const matchCount = matchingAnalysis.candidates.length;
  const transferCount = ownershipAnalysis.candidates.length;
  const pendingCount = duplicateCount + matchCount + transferCount;
  const resolvedCount =
    eventsAnalysis.resolved.length +
    matchingAnalysis.resolved.length +
    ownershipAnalysis.resolved.length;
  const onlySession = storageStatus === 'unavailable';

  const selectTab = (next: ReviewTab): void => {
    setTab(next);
    if (next === 'pending') pendingTabRef.current?.focus();
    else resolvedTabRef.current?.focus();
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      selectTab(tab === 'pending' ? 'resolved' : 'pending');
    }
  };

  const visibleCandidates = eventsAnalysis.candidates.slice(0, visibleDuplicates);
  const remainingCandidates = duplicateCount - visibleCandidates.length;
  const visibleMatchCandidates = matchingAnalysis.candidates.slice(0, visibleMatches);
  const remainingMatches = matchCount - visibleMatchCandidates.length;
  const visibleTransferCandidates = ownershipAnalysis.candidates.slice(0, visibleTransfers);
  const remainingTransfers = transferCount - visibleTransferCandidates.length;

  const resolvedRows = [
    ...eventsAnalysis.resolved.map((item) => ({
      kind: 'dedupe' as const,
      item,
      decidedAt: item.decidedAt,
      key: `dupe-${item.key}`,
    })),
    ...matchingAnalysis.resolved.map((item) => ({
      kind: 'match' as const,
      item,
      decidedAt: item.decidedAt,
      key: `match-${item.key}`,
    })),
    ...ownershipAnalysis.resolved.map((item) => ({
      kind: 'transfer' as const,
      item,
      decidedAt: item.decidedAt,
      key: `transfer-${item.key}`,
    })),
  ].sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || a.key.localeCompare(b.key));

  const editingCandidate = editingTransferKey
    ? ownershipAnalysis.transfers.find((item) => item.id === editingTransferKey)
    : undefined;

  const pendingRememberCount = rememberTarget
    ? ownershipAnalysis.candidates.filter(
        (item) =>
          item.id !== rememberTarget.id && item.destinationKey === rememberTarget.destinationKey,
      ).length
    : 0;

  const closeRememberDialog = (): void => {
    if (rememberBusy) return;
    setRememberTarget(null);
    setRememberError(null);
  };

  const confirmRemember = async (): Promise<void> => {
    if (!rememberTarget || rememberBusy) return;
    setRememberBusy(true);
    setRememberError(null);
    try {
      const result = await onRememberTransfer?.(rememberTarget);
      if (result === false) {
        setRememberError('Rekening tujuan belum tersimpan. Data lama tetap dipakai. Coba lagi.');
        return;
      }
      if (editingTransferKey === rememberTarget.id) setEditingTransferKey(null);
      setRememberTarget(null);
    } catch {
      setRememberError('Rekening tujuan belum tersimpan. Data lama tetap dipakai. Coba lagi.');
    } finally {
      setRememberBusy(false);
    }
  };

  const runEditingAction = async (
    action: (() => Promise<boolean | void> | boolean | void) | undefined,
  ): Promise<void> => {
    const result = await action?.();
    if (result !== false) setEditingTransferKey(null);
  };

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
                        <span className="review-section-count">{duplicateCount} kandidat</span>
                      </div>
                      <div className="review-card-list">
                        {visibleCandidates.map((candidate) => (
                          <DuplicateReviewCard
                            key={candidate.id}
                            candidate={candidate}
                            locked={locked}
                            busy={busyKey === candidate.id}
                            {...(busyKey === candidate.id
                              ? { busyAction: busyAction === 'merge' ? 'merge' : 'separate' }
                              : {})}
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
                          onClick={() => setVisibleDuplicates((count) => count + CANDIDATE_LIMIT)}
                        >
                          Tampilkan {remainingCandidates} kandidat lainnya
                        </button>
                      )}
                    </section>
                  )}
                  {visibleMatchCandidates.length > 0 && (
                    <section className="review-section" aria-labelledby="match-section-title">
                      <div className="review-section-head">
                        <h2 id="match-section-title">Pencocokan GoPay dan Gojek</h2>
                        <span className="review-section-count">{matchCount} kandidat</span>
                      </div>
                      <div className="review-card-list">
                        {visibleMatchCandidates.map((candidate) => (
                          <GoPayGojekReviewCard
                            key={candidate.id}
                            candidate={candidate}
                            locked={locked}
                            busy={busyKey === candidate.id}
                            {...(busyKey === candidate.id
                              ? { busyAction: busyAction === 'confirm' ? 'confirm' : 'separate' }
                              : {})}
                            error={errors[candidate.id] ?? null}
                            onConfirm={() => onMatchDecision?.(candidate.id, 'confirmed')}
                            onSeparate={() => onMatchDecision?.(candidate.id, 'separated')}
                            {...(onOpenPage ? { onOpenPage } : {})}
                          />
                        ))}
                      </div>
                      {remainingMatches > 0 && (
                        <button
                          type="button"
                          className="btn-ghost show-more"
                          onClick={() => setVisibleMatches((count) => count + CANDIDATE_LIMIT)}
                        >
                          Tampilkan {remainingMatches} kandidat lainnya
                        </button>
                      )}
                    </section>
                  )}
                  {visibleTransferCandidates.length > 0 && (
                    <section className="review-section" aria-labelledby="transfer-section-title">
                      <div className="review-section-head">
                        <h2 id="transfer-section-title" tabIndex={-1}>
                          Transfer yang perlu ditinjau
                        </h2>
                        <span className="review-section-count">{transferCount} kandidat</span>
                      </div>
                      <div className="review-card-list">
                        {visibleTransferCandidates.map((candidate) => (
                          <TransferReviewCard
                            key={candidate.id}
                            candidate={candidate}
                            locked={locked}
                            busy={busyKey === candidate.id}
                            {...(busyKey === candidate.id &&
                            (busyAction === 'once' ||
                              busyAction === 'remember' ||
                              busyAction === 'not-internal')
                              ? { busyAction }
                              : {})}
                            error={errors[candidate.id] ?? null}
                            onMarkOnce={() => {
                              void onTransferDecision?.(candidate.id, 'internal-once');
                            }}
                            onRemember={() => {
                              setRememberError(null);
                              setRememberTarget(candidate);
                            }}
                            onNotInternal={() => {
                              void onTransferDecision?.(candidate.id, 'not-internal');
                            }}
                            {...(onOpenPage ? { onOpenPage } : {})}
                          />
                        ))}
                      </div>
                      {remainingTransfers > 0 && (
                        <button
                          type="button"
                          className="btn-ghost show-more"
                          onClick={() => setVisibleTransfers((count) => count + CANDIDATE_LIMIT)}
                        >
                          Tampilkan {remainingTransfers} kandidat lainnya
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
              {editingCandidate && (
                <section className="review-section" aria-labelledby="editing-transfer-title">
                  <div className="review-section-head">
                    <h2 id="editing-transfer-title">Ubah penandaan</h2>
                  </div>
                  <TransferReviewCard
                    candidate={editingCandidate}
                    editing
                    locked={locked}
                    busy={busyKey === editingCandidate.id}
                    {...(busyKey === editingCandidate.id &&
                    (busyAction === 'once' ||
                      busyAction === 'remember' ||
                      busyAction === 'not-internal')
                      ? { busyAction }
                      : {})}
                    error={errors[editingCandidate.id] ?? null}
                    onMarkOnce={() => {
                      void runEditingAction(() =>
                        onTransferDecision?.(editingCandidate.id, 'internal-once'),
                      );
                    }}
                    onRemember={() => {
                      setRememberError(null);
                      setRememberTarget(editingCandidate);
                    }}
                    onNotInternal={() => {
                      void runEditingAction(() =>
                        onTransferDecision?.(editingCandidate.id, 'not-internal'),
                      );
                    }}
                    onCancelEdit={() => setEditingTransferKey(null)}
                    {...(onOpenPage ? { onOpenPage } : {})}
                  />
                </section>
              )}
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
                    {resolvedRows.map((row) => {
                      if (row.kind === 'dedupe') {
                        return (
                          <ResolvedDedupeRow
                            key={row.key}
                            item={row.item}
                            onlySession={onlySession}
                            locked={locked}
                            busy={busyKey === row.item.key}
                            error={errors[row.item.key]}
                            onUndo={() => onUndoDedupe?.(row.item.key)}
                          />
                        );
                      }
                      if (row.kind === 'match') {
                        return (
                          <ResolvedMatchRow
                            key={row.key}
                            item={row.item}
                            onlySession={onlySession}
                            locked={locked}
                            busy={busyKey === row.item.key}
                            error={errors[row.item.key]}
                            onUndo={() => onUndoMatch?.(row.item.key)}
                          />
                        );
                      }
                      return (
                        <ResolvedTransferRow
                          key={row.key}
                          item={row.item}
                          onlySession={onlySession}
                          locked={locked}
                          busy={busyKey === row.item.key}
                          error={errors[row.item.key]}
                          onUndo={() => {
                            void onUndoTransfer?.(row.item.key);
                          }}
                          onEdit={() => {
                            setEditingTransferKey(row.item.key);
                            setRememberError(null);
                          }}
                        />
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>
          )}
        </>
      )}

      {rememberTarget && (
        <RememberAccountDialog
          open
          candidate={rememberTarget}
          pendingCount={pendingRememberCount}
          busy={rememberBusy}
          error={rememberError}
          onCancel={closeRememberDialog}
          onConfirm={() => void confirmRemember()}
        />
      )}
    </section>
  );
}
