import { Fragment, useRef, useState } from 'react';

import {
  allProjectTagNames,
  merchantLabelFor,
  otherMerchantTransactionCount,
  projectTagFor,
  resolveCategory,
} from '../analysis/categories';
import type { CanonicalEvent } from '../analysis/events';
import type { OwnershipAnalysis } from '../analysis/ownership';
import { FEE_LIKE_WORD, cardRepaymentEventIds } from '../analysis/shared';
import { CategoryDialog } from '../dialogs/CategoryDialog';
import { ProjectTagDialog } from '../dialogs/ProjectTagDialog';
import { formatSignedMoney } from '../model';
import type { Rules } from '../store';
import { EvidenceList } from '../ui/Evidence';
import { FilterBar } from '../ui/FilterBar';
import type { FilterOptions, FilterState } from '../ui/filters';
import { formatDisplayDate } from '../ui/format';

export type KindFilter =
  | 'semua'
  | 'pengeluaran'
  | 'pemasukan'
  | 'transfer-internal'
  | 'pelunasan-pokok'
  | 'bunga-biaya'
  | 'dana-belum-terlacak'
  | 'perlu-ditinjau';

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: 'semua', label: 'Semua jenis transaksi' },
  { value: 'pengeluaran', label: 'Pengeluaran' },
  { value: 'pemasukan', label: 'Pemasukan' },
  { value: 'transfer-internal', label: 'Transfer internal' },
  { value: 'pelunasan-pokok', label: 'Pelunasan pokok kartu' },
  { value: 'bunga-biaya', label: 'Bunga & biaya' },
  { value: 'dana-belum-terlacak', label: 'Dana belum terlacak' },
  { value: 'perlu-ditinjau', label: 'Perlu ditinjau' },
];

export interface TransaksiViewProps {
  events: CanonicalEvent[];
  rules: Rules;
  ownershipAnalysis: OwnershipAnalysis;
  filters: FilterState;
  filterOptions: FilterOptions;
  locked?: boolean;
  kindFilter?: KindFilter;
  onKindFilterChange?: (next: KindFilter) => void;
  onFiltersChange: (next: FilterState) => void;
  onClearProjectFilter: () => void;
  onSaveCategoryCorrection: (eventId: string, categoryId: string) => Promise<boolean>;
  onRemoveCategoryCorrection: (eventId: string) => Promise<boolean>;
  onSaveMerchantRule: (eventId: string, categoryId: string) => Promise<boolean>;
  onSaveProjectTag: (eventId: string, tagName: string | null) => Promise<boolean>;
  onOpenPage?: (reportKey: string, page: number) => void;
}

function isFeeLike(event: CanonicalEvent): boolean {
  return (
    event.entryType === 'fee' ||
    event.entryType === 'tax' ||
    event.entryType === 'interest' ||
    FEE_LIKE_WORD.test(event.description) ||
    /\bBUNGA\b/i.test(event.description)
  );
}

function displayKind(
  event: CanonicalEvent,
  classification: OwnershipAnalysis['classifications'][string] | undefined,
  repaymentIds: ReadonlySet<string>,
): { kind: KindFilter; label: string } {
  if (repaymentIds.has(event.id))
    return { kind: 'pelunasan-pokok', label: 'Pelunasan pokok kartu' };
  if (classification === 'internal-transfer')
    return { kind: 'transfer-internal', label: 'Transfer internal' };
  if (classification === 'untracked')
    return { kind: 'dana-belum-terlacak', label: 'Dana belum terlacak' };
  if (classification === 'needs-review') return { kind: 'perlu-ditinjau', label: 'Perlu ditinjau' };
  if (isFeeLike(event)) return { kind: 'bunga-biaya', label: 'Bunga & biaya' };
  if (classification === 'income') return { kind: 'pemasukan', label: 'Pemasukan' };
  return { kind: 'pengeluaran', label: 'Pengeluaran' };
}

function matchesKindFilter(
  event: CanonicalEvent,
  classification: OwnershipAnalysis['classifications'][string] | undefined,
  kindFilter: KindFilter,
  repaymentIds: ReadonlySet<string>,
): boolean {
  if (kindFilter === 'semua') return true;
  if (kindFilter === 'pengeluaran') {
    return classification === 'expense' && !repaymentIds.has(event.id);
  }
  const display = displayKind(event, classification, repaymentIds);
  return display.kind === kindFilter;
}

/** Rute Transaksi: filter bersama, tabel bukti, editor Kategori dan Penanda proyek. */
export function TransaksiView({
  events,
  rules,
  ownershipAnalysis,
  filters,
  filterOptions,
  locked = false,
  kindFilter: controlledKindFilter,
  onKindFilterChange,
  onFiltersChange,
  onClearProjectFilter,
  onSaveCategoryCorrection,
  onRemoveCategoryCorrection,
  onSaveMerchantRule,
  onSaveProjectTag,
  onOpenPage,
}: TransaksiViewProps) {
  const [localKindFilter, setLocalKindFilter] = useState<KindFilter>('semua');
  const kindFilter = controlledKindFilter ?? localKindFilter;
  const setKindFilter = (next: KindFilter): void => {
    setLocalKindFilter(next);
    onKindFilterChange?.(next);
  };
  const [visibleCount, setVisibleCount] = useState(50);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [dialog, setDialog] = useState<{ type: 'category' | 'tag'; eventId: string } | null>(null);
  const [dialogBusy, setDialogBusy] = useState<'correction' | 'merchant' | 'remove' | 'tag' | null>(
    null,
  );
  const [dialogError, setDialogError] = useState<string | null>(null);
  const doneRef = useRef<HTMLParagraphElement | null>(null);
  const repaymentIds = cardRepaymentEventIds(events);

  const matchesFilters = (event: CanonicalEvent): boolean => {
    if (filters.month && event.date.slice(0, 7) !== filters.month) return false;
    if (event.amount.currency !== filters.currency) return false;
    const classification = ownershipAnalysis.classifications[event.id];
    if (!matchesKindFilter(event, classification, kindFilter, repaymentIds)) return false;
    if (filters.project !== 'semua') {
      if (classification !== 'expense') return false;
      const tag = projectTagFor(rules, event.id);
      if (filters.project === 'tanpa') return !tag;
      return tag === filters.project;
    }
    return true;
  };

  const filtered = events
    .filter(matchesFilters)
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        (b.row.time ?? '').localeCompare(a.row.time ?? '') ||
        a.id.localeCompare(b.id),
    );
  const visible = filtered.slice(0, visibleCount);
  const remaining = filtered.length - visible.length;

  const toggleExpanded = (id: string): void => {
    setExpanded((previous) => ({ ...previous, [id]: !previous[id] }));
  };

  const openDialog = (type: 'category' | 'tag', eventId: string): void => {
    if (locked) return;
    setDialogError(null);
    setDialog(null);
    setDialog({ type, eventId });
  };

  const dialogEvent = dialog ? events.find((event) => event.id === dialog.eventId) : undefined;

  const runDialogAction = async (
    action: 'correction' | 'merchant' | 'remove' | 'tag',
    work: () => Promise<boolean>,
    errorMessage: string,
  ): Promise<void> => {
    if (dialogBusy) return;
    setDialogBusy(action);
    setDialogError(null);
    try {
      const ok = await work();
      if (ok) {
        setDialog(null);
        setDialogError(null);
      } else {
        setDialogError(errorMessage);
      }
    } catch {
      setDialogError(errorMessage);
    } finally {
      setDialogBusy(null);
    }
  };

  const categoryError = 'Kategori belum tersimpan. Data lama tetap dipakai. Coba lagi.';
  const tagError = 'Penanda proyek belum tersimpan. Data lama tetap dipakai. Coba lagi.';

  return (
    <section className="transaksi-view" aria-labelledby="transaksi-heading">
      <header className="view-head">
        <p className="eyebrow">DAFTAR TRANSAKSI</p>
        <h1 id="transaksi-heading" tabIndex={-1}>
          Daftar transaksi
        </h1>
        <p className="view-lead">
          Semua transaksi yang dihitung Rekon, dengan bukti sumber yang bisa dibuka.
        </p>
      </header>

      {events.length > 0 && (
        <FilterBar
          filters={filters}
          options={filterOptions}
          disabled={locked}
          onChange={(next) => {
            setVisibleCount(50);
            onFiltersChange(next);
          }}
          onClearProject={onClearProjectFilter}
        />
      )}

      {events.length === 0 ? (
        <div className="empty-state">
          <h2>Belum ada transaksi untuk ditampilkan.</h2>
          <p>Impor laporan lebih dulu.</p>
          <a className="btn-primary empty-action" href="#/laporan">
            Tambah laporan
          </a>
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-state empty-state-compact">
          <h2>Tidak ada transaksi untuk filter ini.</h2>
          <p>Ubah bulan, mata uang, atau Penanda proyek.</p>
          {filters.project !== 'semua' && (
            <button type="button" className="btn-ghost" onClick={onClearProjectFilter}>
              Hapus filter Penanda proyek
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="transaksi-controls">
            <p className="transaksi-range" aria-live="polite">
              {filtered.length === 0
                ? 'Tidak ada transaksi'
                : `Menampilkan 1-${visible.length} dari ${filtered.length} transaksi`}
            </p>
            <label className="kind-filter-label" htmlFor="filter-kind">
              Tampilkan:
            </label>
            <select
              id="filter-kind"
              className="kind-filter"
              aria-label="Jenis transaksi"
              value={kindFilter}
              disabled={locked}
              onChange={(event) => {
                setKindFilter(event.target.value as KindFilter);
                setVisibleCount(50);
              }}
            >
              {KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div
            className="table-scroll transaksi-table-scroll"
            role="region"
            aria-label="Tabel daftar transaksi"
            tabIndex={0}
          >
            <table className="transaksi-table">
              <caption className="sr-only">
                Daftar transaksi. Tanggal belanja untuk Pengeluaran, tanggal transaksi untuk baris
                lain.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Tanggal</th>
                  <th scope="col">Keterangan</th>
                  <th scope="col">Kategori</th>
                  <th scope="col">Penanda proyek</th>
                  <th scope="col" className="num">
                    Nominal
                  </th>
                  <th scope="col">Bukti</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((event) => {
                  const classification = ownershipAnalysis.classifications[event.id];
                  const display = displayKind(event, classification, repaymentIds);
                  const expense = classification === 'expense' && !repaymentIds.has(event.id);
                  const resolution = expense ? resolveCategory(event, rules) : undefined;
                  const tag = expense ? projectTagFor(rules, event.id) : undefined;
                  const isExpanded = Boolean(expanded[event.id]);
                  const accountLabel = [event.provider, event.account ?? event.variant]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <Fragment key={event.id}>
                      <tr className="tx-row" data-transaction-id={event.id}>
                        <td className="tx-date" data-label="Tanggal">
                          <span className="cell-date">{formatDisplayDate(event.date)}</span>
                          {event.row.time && <span className="cell-time">{event.row.time}</span>}
                          {event.row.postedDate && event.row.postedDate !== event.date && (
                            <span className="cell-posted">
                              Pembukuan {formatDisplayDate(event.row.postedDate)}
                            </span>
                          )}
                        </td>
                        <td className="tx-description" data-label="Keterangan">
                          <div className="tx-desc-main">{event.description || 'Transaksi'}</div>
                          <div className="tx-tags">
                            <span className={`entry-tag entry-tag-${display.kind}`}>
                              {display.label}
                            </span>
                            {event.matchedOrder && (
                              <span className="match-chip">Cocok dengan pesanan Gojek</span>
                            )}
                            <span className="tx-account">{accountLabel}</span>
                          </div>
                        </td>
                        <td className="tx-category" data-label="Kategori">
                          {expense && resolution ? (
                            <>
                              <button
                                type="button"
                                className="category-trigger"
                                disabled={locked}
                                onClick={() => openDialog('category', event.id)}
                              >
                                {resolution.categoryName}
                                <span aria-hidden="true"> ▾</span>
                              </button>
                              <span className="category-source">
                                Sumber kategori: {resolution.sourceLabel}
                              </span>
                            </>
                          ) : (
                            <span className="missing">Tidak berlaku</span>
                          )}
                        </td>
                        <td className="tx-project" data-label="Penanda proyek">
                          {expense ? (
                            <button
                              type="button"
                              className={`project-trigger${tag ? '' : ' project-trigger-empty'}`}
                              disabled={locked}
                              onClick={() => openDialog('tag', event.id)}
                              title={tag}
                            >
                              {tag ?? '+ Penanda proyek'}
                              {tag && <span aria-hidden="true"> ▾</span>}
                            </button>
                          ) : (
                            <span className="missing">Tidak berlaku</span>
                          )}
                        </td>
                        <td className="num tx-nominal" data-label="Nominal">
                          <span
                            className={event.amount.minor < 0 ? 'nominal-debit' : 'nominal-credit'}
                          >
                            {formatSignedMoney(event.amount)}
                          </span>
                        </td>
                        <td className="tx-evidence" data-label="Bukti">
                          <button
                            type="button"
                            className="evidence-toggle"
                            aria-expanded={isExpanded}
                            onClick={() => toggleExpanded(event.id)}
                          >
                            {event.evidence.length} bukti
                            <span aria-hidden="true"> {isExpanded ? '▴' : '▾'}</span>
                          </button>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="tx-evidence-row">
                          <td colSpan={6}>
                            <EvidenceList
                              items={event.evidence.map((evidence, index) => ({
                                label: `Bukti ${index + 1}`,
                                evidence,
                              }))}
                              locked={locked}
                              {...(onOpenPage ? { onOpenPage } : {})}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {remaining > 0 ? (
            <button
              type="button"
              className="btn-ghost show-more"
              onClick={() => {
                const next = visibleCount + 50;
                setVisibleCount(next);
                if (next >= filtered.length) {
                  window.setTimeout(() => doneRef.current?.focus(), 0);
                }
              }}
            >
              Tampilkan 50 transaksi lagi (sisa {remaining})
            </button>
          ) : (
            <p className="transaksi-done" tabIndex={-1} ref={doneRef}>
              Semua transaksi sudah ditampilkan.
            </p>
          )}
        </>
      )}

      {dialog?.type === 'category' && dialogEvent && (
        <CategoryDialog
          key={`category-${dialogEvent.id}`}
          open
          event={dialogEvent}
          resolution={resolveCategory(dialogEvent, rules)}
          merchantLabel={merchantLabelFor(dialogEvent)}
          hasCorrection={Boolean(rules.categoryCorrections?.[dialogEvent.id])}
          otherAffectedCount={otherMerchantTransactionCount(
            events,
            rules,
            ownershipAnalysis,
            dialogEvent,
          )}
          busy={dialogBusy !== null}
          {...(dialogBusy === 'correction' || dialogBusy === 'merchant' || dialogBusy === 'remove'
            ? { busyAction: dialogBusy }
            : {})}
          error={dialogError}
          onCancel={() => {
            if (!dialogBusy) {
              setDialog(null);
              setDialogError(null);
            }
          }}
          onSaveCorrection={(categoryId) => {
            void runDialogAction(
              'correction',
              () => onSaveCategoryCorrection(dialogEvent.id, categoryId),
              categoryError,
            );
          }}
          onSaveMerchantRule={(categoryId) => {
            void runDialogAction(
              'merchant',
              () => onSaveMerchantRule(dialogEvent.id, categoryId),
              categoryError,
            );
          }}
          onRemoveCorrection={() => {
            void runDialogAction(
              'remove',
              () => onRemoveCategoryCorrection(dialogEvent.id),
              categoryError,
            );
          }}
        />
      )}

      {dialog?.type === 'tag' && dialogEvent && (
        <ProjectTagDialog
          key={`tag-${dialogEvent.id}`}
          open
          event={dialogEvent}
          currentTag={projectTagFor(rules, dialogEvent.id)}
          allTags={allProjectTagNames(rules)}
          busy={dialogBusy === 'tag'}
          error={dialogError}
          onCancel={() => {
            if (!dialogBusy) {
              setDialog(null);
              setDialogError(null);
            }
          }}
          onSave={(tagName) => {
            void runDialogAction('tag', () => onSaveProjectTag(dialogEvent.id, tagName), tagError);
          }}
        />
      )}
    </section>
  );
}
