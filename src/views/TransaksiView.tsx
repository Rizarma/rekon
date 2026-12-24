import { accountChipLabel } from '../accountLabel';
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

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
import { UploadIcon } from '../icons';
import { formatSignedMoney } from '../model';
import type { Rules } from '../store';
import { categoryLabel, categorySourceLabel } from '../ui/categories';
import { EvidenceList } from '../ui/Evidence';
import { FilterBar } from '../ui/FilterBar';
import type { FilterOptions, FilterState } from '../ui/filters';
import { formatDisplayDate } from '../ui/format';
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
  | 'perlu-ditinjau';

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: 'semua', label: 'All transaction types' },
  { value: 'pengeluaran', label: 'Spending' },
  { value: 'pemasukan', label: 'Income' },
  { value: 'transfer-internal', label: 'Internal transfers' },
  { value: 'pelunasan-pokok', label: 'Card principal repayments' },
  { value: 'bunga-biaya', label: 'Interest & fees' },
  { value: 'dana-belum-terlacak', label: 'Untracked funds' },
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
    return { kind: 'pelunasan-pokok', label: 'Card principal repayment' };
  if (classification === 'internal-transfer')
    return { kind: 'transfer-internal', label: 'Internal transfer' };
  if (classification === 'untracked')
    return { kind: 'dana-belum-terlacak', label: 'Untracked funds' };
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

/** Transactions route: shared filters, evidence table, Category and Project tag editors. */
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
  const tableTabRef = useRef<HTMLButtonElement | null>(null);
  const decisionTabRef = useRef<HTMLButtonElement | null>(null);
  const sourcesTabRef = useRef<HTMLButtonElement | null>(null);
  const focusDecisionTabRef = useRef(false);
  const repaymentIds = cardRepaymentEventIds(events);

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
    if (next === mode) {
      if (focusTab) focusModeTab(next);
      return;
    }
    onModeChange?.(next);
    if (focusTab) focusModeTab(next);
  };

  const onModeKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const order: TxMode[] = ['sources', 'table', 'decisions'];
    const index = order.indexOf(mode);
    let next: TxMode | null = null;
    if (event.key === 'ArrowRight') {
      next = order[(index + 1) % order.length] ?? 'sources';
    } else if (event.key === 'ArrowLeft') {
      next = order[(index - 1 + order.length) % order.length] ?? 'sources';
    } else if (event.key === 'Home') {
      next = 'sources';
    } else if (event.key === 'End') {
      next = 'decisions';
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

  const categoryError = 'Category was not saved. Previous data is still in use. Try again.';
  const tagError = 'Project tag was not saved. Previous data is still in use. Try again.';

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
            tabIndex={mode === 'sources' ? 0 : -1}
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
            Sources ({sourceCount})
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
            tabIndex={mode === 'table' ? 0 : -1}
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
            tabIndex={mode === 'decisions' ? 0 : -1}
            onClick={() => selectMode('decisions')}
            onKeyDown={onModeKeyDown}
          >
            Needs decision ({pendingReviewCount})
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
          <FilterBar
            filters={filters}
            options={filterOptions}
            disabled
            onChange={onFiltersChange}
            onClearProject={onClearProjectFilter}
          />
          <p className="sy-decision-note">
            Decisions apply to all loaded reports, not only the selected month.
          </p>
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
              setVisibleCount(50);
              onFiltersChange(next);
            }}
            onClearProject={onClearProjectFilter}
            {...(events.length > 0 && filtered.length > 0
              ? {
                  extraFilter: (
                    <div className="sy-kind-control">
                      <span className="sy-select-wrap">
                        <select
                          id="filter-kind"
                          className="kind-filter sy-select"
                          aria-label="Transaction type"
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
                      </span>
                    </div>
                  ),
                  trailing: (
                    <div className="transaksi-controls sy-tx-controls">
                      <p className="transaksi-range sy-tx-range" aria-live="polite">
                        Showing 1-{visible.length} of {filtered.length} transactions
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
              <p>Change the month, currency, or project tag.</p>
              {filters.project !== 'semua' && (
                <button
                  type="button"
                  className="sy-btn sy-btn--ghost"
                  onClick={onClearProjectFilter}
                >
                  Clear project filter
                </button>
              )}
            </section>
          ) : (
            <>
              <div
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
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Description</th>
                      <th scope="col">Category</th>
                      <th scope="col">Project tag</th>
                      <th scope="col" className="num">
                        Amount
                      </th>
                      <th scope="col">Evidence</th>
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
                      const accountLabel = accountChipLabel(event);
                      return (
                        <Fragment key={event.id}>
                          <tr className="tx-row" data-transaction-id={event.id}>
                            <td className="tx-date" data-label="Date">
                              <span className="cell-date">{formatDisplayDate(event.date)}</span>
                              {event.row.time && (
                                <span className="cell-time">{event.row.time}</span>
                              )}
                              {event.row.postedDate && event.row.postedDate !== event.date && (
                                <span className="cell-posted">
                                  Posted {formatDisplayDate(event.row.postedDate)}
                                </span>
                              )}
                            </td>
                            <td className="tx-description" data-label="Description">
                              <div className="tx-desc-main">
                                {event.description || 'Transaction'}
                              </div>
                              <div className="tx-tags">
                                <span className={`entry-tag entry-tag-${display.kind}`}>
                                  {display.label}
                                </span>
                                {event.matchedOrder && (
                                  <span className="match-chip">Matches Gojek order</span>
                                )}
                                <span className="tx-account">{accountLabel}</span>
                              </div>
                            </td>
                            <td className="tx-category" data-label="Category">
                              {expense && resolution ? (
                                <>
                                  <button
                                    type="button"
                                    className="category-trigger sy-chip-btn"
                                    disabled={locked}
                                    onClick={() => openDialog('category', event.id)}
                                  >
                                    {categoryLabel(resolution.categoryId, resolution.categoryName)}
                                    <span aria-hidden="true"> ▾</span>
                                  </button>
                                  <span className="category-source">
                                    Category source: {categorySourceLabel(resolution.source)}
                                  </span>
                                </>
                              ) : (
                                <span className="missing">Not applicable</span>
                              )}
                            </td>
                            <td className="tx-project" data-label="Project tag">
                              {expense ? (
                                <button
                                  type="button"
                                  className={`project-trigger sy-chip-btn${tag ? '' : ' project-trigger-empty'}`}
                                  disabled={locked}
                                  onClick={() => openDialog('tag', event.id)}
                                  title={tag}
                                >
                                  {tag ?? '+ Project tag'}
                                  {tag && <span aria-hidden="true"> ▾</span>}
                                </button>
                              ) : (
                                <span className="missing">Not applicable</span>
                              )}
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
                            <td className="tx-evidence" data-label="Evidence">
                              <button
                                type="button"
                                className="evidence-toggle sy-chip-btn"
                                aria-expanded={isExpanded}
                                onClick={() => toggleExpanded(event.id)}
                              >
                                {event.evidence.length} evidence
                                <span aria-hidden="true"> {isExpanded ? '▴' : '▾'}</span>
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="tx-evidence-row">
                              <td colSpan={6}>
                                <EvidenceList
                                  items={event.evidence.map((evidence, index) => ({
                                    label: `Evidence ${index + 1}`,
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
                  className="sy-btn sy-btn--ghost show-more"
                  onClick={() => {
                    const next = visibleCount + 50;
                    setVisibleCount(next);
                    if (next >= filtered.length) {
                      window.setTimeout(() => doneRef.current?.focus(), 0);
                    }
                  }}
                >
                  Show 50 more transactions ({remaining})
                </button>
              ) : (
                <p className="transaksi-done" tabIndex={-1} ref={doneRef}>
                  All transactions shown.
                </p>
              )}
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
