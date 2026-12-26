import { accountChipLabel } from '../accountLabel';
import { ChevronDown, ChevronLeft, ChevronRight, Link2, Plus, Tag } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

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
import { ReceiptIcon, UploadIcon } from '../icons';
import { formatSignedMoney } from '../model';
import type { Rules } from '../store';
import { categoryLabel, categorySourceLabel } from '../ui/categories';
import { FilterBar } from '../ui/FilterBar';
import type { FilterOptions, FilterState } from '../ui/filters';
import { formatDisplayDate } from '../ui/format';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZE_SELECT_OPTIONS,
  paginate,
  paginationItems,
} from '../ui/pagination';
import { SySelect } from '../ui/SySelect';
import { DecisionQueue, type DecisionQueueProps } from './DecisionQueue';

export type TxMode = 'table' | 'decisions' | 'sources';
export type DecisionQueueInput = Pick<DecisionQueueProps, 'hasReports' | 'eventsAnalysis'> &
  Partial<Omit<DecisionQueueProps, 'hasReports' | 'eventsAnalysis'>>;

export type KindFilter =
  | 'semua'
  | 'pengeluaran'
  | 'pemasukan'
  | 'transfer-internal'
  | 'pelunasan-pokok'
  | 'bunga-biaya'
  | 'dana-belum-terlacak'
  | 'penarikan-tunai'
  | 'perlu-ditinjau';

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: 'semua', label: 'All transaction types' },
  { value: 'pengeluaran', label: 'Spending' },
  { value: 'pemasukan', label: 'Income' },
  { value: 'transfer-internal', label: 'Internal transfers' },
  { value: 'pelunasan-pokok', label: 'Card principal repayments' },
  { value: 'bunga-biaya', label: 'Interest & fees' },
  { value: 'dana-belum-terlacak', label: 'Untracked funds' },
  { value: 'penarikan-tunai', label: 'Cash withdrawals' },
];

export interface TransaksiViewProps {
  events: CanonicalEvent[];
  rules: Rules;
  ownershipAnalysis: OwnershipAnalysis;
  filters: FilterState;
  filterOptions: FilterOptions;
  mode?: TxMode;
  onModeChange?: (next: TxMode) => void;
  pendingReviewCount?: number;
  sourceCount?: number;
  sourceHasWarning?: boolean;
  sourceWarningTone?: 'amber' | 'coral';
  sourcesPanel?: ReactNode;
  busy?: boolean;
  onImportPdf?: () => void;
  decision?: DecisionQueueInput;
  locked?: boolean;
  kindFilter?: KindFilter;
  onKindFilterChange?: (next: KindFilter) => void;
  onFiltersChange: (next: FilterState) => void;
  onClearProjectFilter: () => void;
  onSaveCategoryCorrection: (eventId: string, categoryId: string) => Promise<boolean>;
  onRemoveCategoryCorrection: (eventId: string) => Promise<boolean>;
  onSaveMerchantRule: (eventId: string, categoryId: string) => Promise<boolean>;
  onSaveProjectTag: (eventId: string, tagName: string | null) => Promise<boolean>;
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
    return { kind: 'pelunasan-pokok', label: 'Card principal repayment' };
  if (classification === 'internal-transfer')
    return { kind: 'transfer-internal', label: 'Internal transfer' };
  if (classification === 'untracked')
    return { kind: 'dana-belum-terlacak', label: 'Untracked funds' };
  if (classification === 'withdrawal') return { kind: 'penarikan-tunai', label: 'Cash withdrawal' };
  if (classification === 'needs-review') return { kind: 'perlu-ditinjau', label: 'Needs review' };
  if (isFeeLike(event)) return { kind: 'bunga-biaya', label: 'Interest & fees' };
  if (classification === 'income') return { kind: 'pemasukan', label: 'Income' };
  return { kind: 'pengeluaran', label: 'Spending' };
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

/** Transactions route: shared filters, evidence table, Category and Tag editors. */
export function TransaksiView({
  events,
  rules,
  ownershipAnalysis,
  filters,
  filterOptions,
  mode = 'table',
  onModeChange,
  pendingReviewCount = 0,
  sourceCount = 0,
  sourceHasWarning = false,
  sourceWarningTone = 'amber',
  sourcesPanel,
  busy = false,
  onImportPdf,
  decision,
  locked = false,
  kindFilter: controlledKindFilter,
  onKindFilterChange,
  onFiltersChange,
  onClearProjectFilter,
  onSaveCategoryCorrection,
  onRemoveCategoryCorrection,
  onSaveMerchantRule,
  onSaveProjectTag,
}: TransaksiViewProps) {
  const [localKindFilter, setLocalKindFilter] = useState<KindFilter>('semua');
  const kindFilter = controlledKindFilter ?? localKindFilter;
  const setKindFilter = (next: KindFilter): void => {
    setLocalKindFilter(next);
    onKindFilterChange?.(next);
  };
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);
  const sourceEmpty = sourceCount === 0;
  const [dialog, setDialog] = useState<{ type: 'category' | 'tag'; eventId: string } | null>(null);
  const [dialogBusy, setDialogBusy] = useState<'correction' | 'merchant' | 'remove' | 'tag' | null>(
    null,
  );
  const [dialogError, setDialogError] = useState<string | null>(null);
  const tableRef = useRef<HTMLDivElement | null>(null);
  const tableTabRef = useRef<HTMLButtonElement | null>(null);
  const decisionTabRef = useRef<HTMLButtonElement | null>(null);
  const sourcesTabRef = useRef<HTMLButtonElement | null>(null);
  const focusDecisionTabRef = useRef(false);
  const repaymentIds = cardRepaymentEventIds(events);

  // Filter changes return to the first page; page size stays as chosen.
  useEffect(() => {
    setPage(1);
  }, [filters.month, filters.currency, filters.project, kindFilter]);

  // Kode lama yang masih memilih Needs review diarahkan ke mode keputusan.
  useEffect(() => {
    if (mode !== 'table' || kindFilter !== 'perlu-ditinjau') return;
    setLocalKindFilter('semua');
    onKindFilterChange?.('semua');
    onModeChange?.('decisions');
  }, [kindFilter, mode, onKindFilterChange, onModeChange]);

  useEffect(() => {
    if (mode !== 'decisions' || !focusDecisionTabRef.current) return;
    focusDecisionTabRef.current = false;
    decisionTabRef.current?.focus();
  }, [mode]);

  const focusModeTab = (target: TxMode): void => {
    if (target === 'table') tableTabRef.current?.focus();
    else if (target === 'decisions') decisionTabRef.current?.focus();
    else sourcesTabRef.current?.focus();
  };

  const selectMode = (next: TxMode, focusTab = false): void => {
    if (sourceEmpty && next !== 'sources') {
      if (focusTab) sourcesTabRef.current?.focus();
      return;
    }
    if (next === mode) {
      if (focusTab) focusModeTab(next);
      return;
    }
    onModeChange?.(next);
    if (focusTab) focusModeTab(next);
  };

  const onModeKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const order: TxMode[] = sourceEmpty ? ['sources'] : ['sources', 'table', 'decisions'];
    const index = order.indexOf(mode);
    let next: TxMode | null = null;
    if (event.key === 'ArrowRight') {
      next = order[(Math.max(index, 0) + 1) % order.length] ?? 'sources';
    } else if (event.key === 'ArrowLeft') {
      next = order[(Math.max(index, 0) - 1 + order.length) % order.length] ?? 'sources';
    } else if (event.key === 'Home') {
      next = 'sources';
    } else if (event.key === 'End') {
      next = order[order.length - 1] ?? 'sources';
    }
    if (!next) return;
    event.preventDefault();
    selectMode(next, true);
  };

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
  const pageSlice = paginate(filtered, page, pageSize);
  const visible = pageSlice.items;

  const scrollTableToTop = (): void => {
    tableRef.current?.scrollIntoView?.({ block: 'start' });
  };

  const goToPage = (next: number): void => {
    const target = Math.min(Math.max(1, next), pageSlice.totalPages);
    if (target === pageSlice.page) return;
    setPage(target);
    scrollTableToTop();
  };

  const changePageSize = (value: string): void => {
    const next = Number.parseInt(value, 10);
    if (!Number.isFinite(next) || next <= 0 || next === pageSize) return;
    setPageSize(next);
    setPage(1);
    scrollTableToTop();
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

  const categoryError = 'Category was not saved. Previous data is still in use. Try again.';
  const tagError = 'Tag was not saved. Previous data is still in use. Try again.';

  return (
    <section className="transaksi-view sy-view" aria-labelledby="transaksi-heading">
      <div className="sy-tx-tab-row">
        <div className="sy-tabs sy-tx-tabs" role="tablist" aria-label="Transaction views">
          <button
            ref={sourcesTabRef}
            type="button"
            role="tab"
            id="transactions-mode-sources"
            className={`sy-tab${mode === 'sources' ? ' is-active' : ''}`}
            aria-selected={mode === 'sources'}
            aria-controls="transactions-panel-sources"
            tabIndex={mode === 'sources' || sourceEmpty ? 0 : -1}
            title={
              sourceHasWarning
                ? sourceWarningTone === 'coral'
                  ? 'A source report was rejected and needs attention'
                  : 'A source report is unverified or not saved'
                : undefined
            }
            onClick={() => selectMode('sources')}
            onKeyDown={onModeKeyDown}
          >
            Sources{!sourceEmpty && ` (${sourceCount})`}
            {sourceHasWarning && (
              <span
                className={`dot${sourceWarningTone === 'coral' ? ' dot--danger' : ''}`}
                aria-hidden="true"
              />
            )}
          </button>
          <button
            ref={tableTabRef}
            type="button"
            role="tab"
            id="transactions-mode-table"
            className={`sy-tab${mode === 'table' ? ' is-active' : ''}`}
            aria-selected={mode === 'table'}
            aria-controls="transactions-panel-table"
            tabIndex={sourceEmpty ? -1 : mode === 'table' ? 0 : -1}
            disabled={sourceEmpty}
            onClick={() => selectMode('table')}
            onKeyDown={onModeKeyDown}
          >
            All transactions
          </button>
          <button
            ref={decisionTabRef}
            type="button"
            role="tab"
            id="transactions-mode-decision"
            className={`sy-tab${mode === 'decisions' ? ' is-active' : ''}`}
            aria-selected={mode === 'decisions'}
            aria-controls="transactions-panel-decision"
            tabIndex={sourceEmpty ? -1 : mode === 'decisions' ? 0 : -1}
            disabled={sourceEmpty}
            onClick={() => selectMode('decisions')}
            onKeyDown={onModeKeyDown}
          >
            Needs decision{!sourceEmpty && ` (${pendingReviewCount})`}
          </button>
        </div>
        {onImportPdf && (
          <button
            type="button"
            className="sy-btn sy-btn--primary sy-tx-import"
            onClick={onImportPdf}
            disabled={locked}
            aria-label={busy ? 'Reading files' : 'Import PDF'}
          >
            {busy ? <span className="spinner spinner-xs" aria-hidden="true" /> : <UploadIcon />}
            <span className="sy-tx-import__label">{busy ? 'Reading...' : 'Import PDF'}</span>
          </button>
        )}
      </div>

      {mode === 'decisions' ? (
        <div
          className="sy-tx-panel sy-tabpanel"
          id="transactions-panel-decision"
          role="tabpanel"
          aria-labelledby="transactions-mode-decision"
          tabIndex={-1}
        >
          <DecisionQueue
            hasReports={false}
            eventsAnalysis={{
              events: [],
              candidates: [],
              resolved: [],
              orphanDecisionKeys: [],
            }}
            {...decision}
            locked={locked}
            onViewTransactions={() => selectMode('table')}
            {...(onImportPdf ? { onImportReport: onImportPdf } : {})}
          />
        </div>
      ) : mode === 'sources' ? (
        <div
          className="sy-tx-panel sy-tabpanel"
          id="transactions-panel-sources"
          role="tabpanel"
          aria-labelledby="transactions-mode-sources"
          tabIndex={-1}
        >
          {sourcesPanel}
        </div>
      ) : (
        <div
          className="sy-tx-panel sy-tabpanel"
          id="transactions-panel-table"
          role="tabpanel"
          aria-labelledby="transactions-mode-table"
        >
          <FilterBar
            filters={filters}
            options={filterOptions}
            disabled={locked}
            onChange={(next) => {
              setPage(1);
              onFiltersChange(next);
            }}
            onClearProject={() => {
              setPage(1);
              onClearProjectFilter();
            }}
            {...(events.length > 0 && filtered.length > 0
              ? {
                  extraFilterActive: kindFilter !== 'semua',
                  extraFilter: (
                    <div className="sy-kind-control">
                      <span className="sy-select-wrap">
                        <SySelect
                          id="filter-kind"
                          className="kind-filter"
                          value={kindFilter}
                          options={KIND_OPTIONS}
                          hug
                          disabled={locked}
                          ariaLabel="Transaction type"
                          onChange={(next) => {
                            setPage(1);
                            setKindFilter(next as KindFilter);
                          }}
                        />
                      </span>
                    </div>
                  ),
                  trailing: (
                    <div className="transaksi-controls sy-tx-controls">
                      <p className="transaksi-range sy-tx-range" aria-live="polite">
                        Showing {pageSlice.start + 1}-{pageSlice.end} of {filtered.length}{' '}
                        transactions
                      </p>
                      {pendingReviewCount > 0 && (
                        <button
                          type="button"
                          className="sy-btn sy-btn--small sy-decision-shortcut"
                          onClick={() => {
                            focusDecisionTabRef.current = true;
                            selectMode('decisions');
                          }}
                        >
                          Needs decision ({pendingReviewCount})
                        </button>
                      )}
                    </div>
                  ),
                }
              : {})}
          />

          {events.length === 0 ? (
            <section
              className="sy-panel sy-empty-state"
              data-empty-state="no-transactions"
              aria-labelledby="transactions-empty-title"
            >
              <span className="sy-empty-icon" aria-hidden="true">
                <ReceiptIcon size={18} />
              </span>
              <h2 id="transactions-empty-title">No transactions yet.</h2>
              <p>Import a report first.</p>
              {onImportPdf ? (
                <button
                  type="button"
                  className="sy-btn sy-btn--primary"
                  onClick={onImportPdf}
                  disabled={locked}
                >
                  Add a report
                </button>
              ) : (
                <a className="sy-btn sy-btn--primary" href="transactions?mode=sources">
                  Add a report
                </a>
              )}
            </section>
          ) : filtered.length === 0 ? (
            <section
              className="sy-panel sy-empty-state"
              data-empty-state="no-filter-results"
              aria-labelledby="transactions-filter-empty-title"
            >
              <h2 id="transactions-filter-empty-title">No transactions for this filter.</h2>
              <p>Change the month, currency, or tag.</p>
              {filters.project !== 'semua' && (
                <button
                  type="button"
                  className="sy-btn sy-btn--ghost"
                  onClick={() => {
                    setPage(1);
                    onClearProjectFilter();
                  }}
                >
                  Clear tag filter
                </button>
              )}
            </section>
          ) : (
            <>
              <div
                ref={tableRef}
                className="table-scroll transaksi-table-scroll"
                role="region"
                aria-label="Transactions table"
                tabIndex={0}
              >
                <table className="transaksi-table sy-tx-table">
                  <caption className="sr-only">
                    Transaction list. Spending date for Spending rows; transaction date for other
                    rows.
                  </caption>
                  <colgroup>
                    <col className="sy-tx-col-date" />
                    <col />
                    <col className="sy-tx-col-category" />
                    <col className="sy-tx-col-project" />
                    <col className="sy-tx-col-amount" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Description</th>
                      <th scope="col">Category</th>
                      <th scope="col">Tag</th>
                      <th scope="col" className="num">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((event) => {
                      const classification = ownershipAnalysis.classifications[event.id];
                      const display = displayKind(event, classification, repaymentIds);
                      const expense = classification === 'expense' && !repaymentIds.has(event.id);
                      const resolution = expense ? resolveCategory(event, rules) : undefined;
                      const tag = expense ? projectTagFor(rules, event.id) : undefined;
                      const accountLabel = accountChipLabel(event);
                      const dateLabel = formatDisplayDate(event.date);
                      const postedLabel =
                        event.row.postedDate && event.row.postedDate !== event.date
                          ? `Posted ${formatDisplayDate(event.row.postedDate)}`
                          : null;
                      return (
                        <tr className="tx-row" key={event.id} data-transaction-id={event.id}>
                          <td className="tx-date" data-label="Date">
                            <span
                              className="tx-date-line"
                              title={postedLabel ? `${dateLabel} · ${postedLabel}` : dateLabel}
                            >
                              <span className="cell-date">{dateLabel}</span>
                              {event.row.time && (
                                <span className="cell-time">{event.row.time}</span>
                              )}
                            </span>
                            {postedLabel && <span className="sr-only">{postedLabel}</span>}
                          </td>
                          <td className="tx-description" data-label="Description">
                            <span className="tx-desc-line">
                              <span
                                className="tx-desc-main"
                                title={event.description || 'Transaction'}
                              >
                                {event.description || 'Transaction'}
                              </span>
                              {event.matchedOrder && (
                                <span className="tx-match" title="Matches Gojek order">
                                  <Link2 size={11} strokeWidth={2} aria-hidden="true" />
                                  <span className="sr-only">Matches Gojek order</span>
                                </span>
                              )}
                              <span className="tx-account" title={accountLabel}>
                                {accountLabel}
                              </span>
                            </span>
                          </td>
                          <td className="tx-category" data-label="Category">
                            {expense && resolution ? (
                              <button
                                type="button"
                                className="sy-tx-quiet-btn sy-tx-category-btn"
                                disabled={locked}
                                title={`Category source: ${categorySourceLabel(resolution.source)}`}
                                onClick={() => openDialog('category', event.id)}
                              >
                                <span className="sy-tx-quiet-text">
                                  {categoryLabel(resolution.categoryId, resolution.categoryName)}
                                </span>
                                <ChevronDown
                                  size={11}
                                  strokeWidth={2}
                                  className="sy-tx-chevron"
                                  aria-hidden="true"
                                />
                                <span className="sr-only">
                                  {' '}
                                  — Category source: {categorySourceLabel(resolution.source)}
                                </span>
                              </button>
                            ) : (
                              <span className="sy-tx-kindtag" title={display.label}>
                                {display.label}
                              </span>
                            )}
                          </td>
                          <td className="tx-project" data-label="Tag">
                            {expense ? (
                              <button
                                type="button"
                                className={`sy-tx-quiet-btn ${
                                  tag ? 'sy-tx-tag-btn' : 'sy-tx-tag-empty'
                                }`}
                                disabled={locked}
                                title={tag ? `Tag: ${tag}` : 'Add tag'}
                                aria-label={tag ? `Tag: ${tag}` : 'Add tag'}
                                onClick={() => openDialog('tag', event.id)}
                              >
                                {tag ? (
                                  <>
                                    <Tag size={11} strokeWidth={2} aria-hidden="true" />
                                    <span className="sy-tx-quiet-text">{tag}</span>
                                    <ChevronDown
                                      size={11}
                                      strokeWidth={2}
                                      className="sy-tx-chevron"
                                      aria-hidden="true"
                                    />
                                  </>
                                ) : (
                                  <>
                                    <Plus size={11} strokeWidth={2.2} aria-hidden="true" />
                                    <span className="sy-tx-quiet-text">Tag</span>
                                  </>
                                )}
                              </button>
                            ) : null}
                          </td>
                          <td className="num tx-nominal" data-label="Amount">
                            <span
                              className={
                                event.amount.minor < 0 ? 'nominal-debit' : 'nominal-credit'
                              }
                            >
                              {formatSignedMoney(event.amount)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="sy-tx-pagination">
                <div className="sy-page-size">
                  <span className="sy-page-size__label">Rows per page</span>
                  <span className="sy-select-wrap sy-page-size__select">
                    <SySelect
                      id="tx-page-size"
                      value={String(pageSize)}
                      options={PAGE_SIZE_SELECT_OPTIONS}
                      disabled={locked}
                      ariaLabel="Rows per page"
                      onChange={changePageSize}
                    />
                  </span>
                </div>
                <nav className="sy-page-nav" aria-label="Transactions pagination">
                  <button
                    type="button"
                    className="sy-page-btn sy-page-btn--step"
                    onClick={() => goToPage(pageSlice.page - 1)}
                    disabled={locked || pageSlice.page <= 1}
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={14} strokeWidth={2} aria-hidden="true" />
                    <span className="sy-page-btn__label">Previous</span>
                  </button>
                  <div className="sy-page-numbers">
                    {paginationItems(pageSlice.page, pageSlice.totalPages).map((item, index) =>
                      item === 'gap' ? (
                        <span key={`gap-${index}`} className="sy-page-gap" aria-hidden="true">
                          …
                        </span>
                      ) : (
                        <button
                          key={`page-${item}`}
                          type="button"
                          className={`sy-page-btn sy-page-num${
                            item === pageSlice.page ? ' is-current' : ''
                          }`}
                          aria-label={`Page ${item}`}
                          aria-current={item === pageSlice.page ? 'page' : undefined}
                          disabled={locked}
                          onClick={() => goToPage(item)}
                        >
                          {item}
                        </button>
                      ),
                    )}
                  </div>
                  <button
                    type="button"
                    className="sy-page-btn sy-page-btn--step"
                    onClick={() => goToPage(pageSlice.page + 1)}
                    disabled={locked || pageSlice.page >= pageSlice.totalPages}
                    aria-label="Next page"
                  >
                    <span className="sy-page-btn__label">Next</span>
                    <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                  </button>
                </nav>
              </div>
            </>
          )}
        </div>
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
