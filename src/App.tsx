import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';

import { bcaAccountLabel, statementDisplayName, variantLabel } from './accountLabel';
import {
  countMerchantRuleUsage,
  merchantKeyFor,
  merchantLabelFor,
  projectTagFor,
  removeCategoryCorrection,
  removeMerchantRule,
  resolveCategory,
  saveCategoryCorrection,
  saveMerchantRule,
  saveProjectTag,
} from './analysis/categories';
import {
  analyzeEvents,
  dedupeDeletionImpact,
  evidenceId,
  withDedupeDecision,
  withoutDedupeDecision,
} from './analysis/events';
import {
  analyzeMatching,
  applyMatchesToEvents,
  withMatchDecision,
  withoutMatchDecision,
  type EstimateOrder,
  type MatchingAnalysis,
} from './analysis/matching';
import { analyzeFlow } from './analysis/flow';
import { analyzeMonthly } from './analysis/monthly';
import {
  analyzeOwnership,
  withRememberedAccount,
  withTransferDecision,
  withoutRememberedAccount,
  withoutTransferDecision,
  type TransferCandidate,
} from './analysis/ownership';
import { ForgetAccountDialog } from './dialogs/ForgetAccountDialog';
import { RuleDeleteDialog } from './dialogs/RuleDeleteDialog';
import {
  DeleteAllDialog,
  DeleteReportDialog,
  QuotaDialog,
  StoragePanel,
  type StorageStatus,
} from './Data';
import {
  CheckIcon,
  FileIcon,
  InfoIcon,
  LockIcon,
  ReceiptIcon,
  TrashIcon,
  UploadIcon,
  WarningIcon,
} from './icons';
import { mergeEntriesByKey } from './mergeEntries';
import { readBatch } from './import';
import {
  formatMinor,
  formatMoney,
  formatSignedMoney,
  formatUnsignedMoney,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
  type StatementPeriod,
  type Warning,
} from './model';
import { PdfSourceDialogs } from './PdfViewerDialog';
import {
  StoreError,
  createStore,
  createStoredReport,
  emptyRules,
  hasAnyRule,
  type RekonStore,
  type Rules,
  type TransferDecision,
} from './store';
import {
  classifyResult,
  formatBillingPeriod,
  formatOrderTime,
  formatPeriod,
  isEstimateResult,
  summarizeBatch,
  summarizeEstimates,
  type BatchSummary,
  type CurrencyTotal,
  type Verdict,
} from './summary';
import {
  DEFAULT_FILTERS,
  buildFilterOptions,
  normalizeFilters,
  type FilterState,
} from './ui/filters';
import { categoryLabel } from './ui/categories';
import { SinyalShell, type AppView } from './ui/SinyalShell';
import { Toast, type ToastMessage } from './ui/Toast';
import { validate } from './validate';
import { HomeView, type HomeTransactionKind } from './views/HomeView';
import { PetaView } from './views/PetaView';
import { StoredRulesPanel } from './views/StoredRulesPanel';
import { TinjauanView } from './views/TinjauanView';
import { TransaksiView, type KindFilter, type TxMode } from './views/TransaksiView';

type StatusTone = 'ok' | 'warning' | 'danger' | 'muted';
type DecisionBusy = {
  key: string;
  action:
    | 'merge'
    | 'separate'
    | 'confirm'
    | 'once'
    | 'remember'
    | 'not-internal'
    | 'category'
    | 'tag'
    | 'merchant'
    | 'undo';
};

const ROUTE_HREFS: Record<AppView, string> = {
  ringkasan: './',
  peta: 'cashflow',
  transaksi: 'transactions',
  laporan: 'reports',
  tinjauan: 'reviews',
};

const TX_TABLE_HREF = 'transactions';
const TX_DECISION_HREF = 'transactions?mode=decisions';

const PATH_VIEWS: Record<string, AppView> = {
  cashflow: 'peta',
  transactions: 'transaksi',
  reports: 'laporan',
  reviews: 'tinjauan',
};

const LEGACY_PATH_VIEWS: Record<string, AppView> = {
  'money-flow': 'peta',
  ringkasan: 'ringkasan',
  peta: 'peta',
  transaksi: 'transaksi',
  laporan: 'laporan',
  tinjauan: 'tinjauan',
};

const LEGACY_HASH_VIEWS: Record<string, AppView> = {
  ...LEGACY_PATH_VIEWS,
  ...PATH_VIEWS,
};

function lastPathSegment(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

/** Rute hash lama tetap dibaca supaya bookmark yang sudah ada tidak rusak. */
function readLegacyHashView(): AppView | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash;
  if (!hash.startsWith('#/')) return null;
  const route = hash.slice(2).split(/[?/]/, 1)[0] ?? '';
  return LEGACY_HASH_VIEWS[route] ?? null;
}

function readPathRoute(): { view: AppView; canonical: boolean } {
  const segment = lastPathSegment(window.location.pathname);
  if (segment === '' || segment === 'index.html') {
    return { view: 'ringkasan', canonical: true };
  }
  const legacy = LEGACY_PATH_VIEWS[segment];
  if (legacy) return { view: legacy, canonical: false };
  const view = PATH_VIEWS[segment];
  if (view) return { view, canonical: true };
  return { view: 'ringkasan', canonical: true };
}

function readViewFromPath(): AppView {
  return readPathRoute().view;
}

function readTxModeFromSearch(): TxMode {
  if (typeof window === 'undefined') return 'table';
  return new URLSearchParams(window.location.search).get('mode') === 'decisions'
    ? 'decisions'
    : 'table';
}

function readInitialView(): AppView | null {
  if (typeof window === 'undefined') return null;
  const legacyHash = readLegacyHashView();
  if (legacyHash) {
    window.history.replaceState(null, '', ROUTE_HREFS[legacyHash]);
    return legacyHash;
  }
  const route = readPathRoute();
  if (!route.canonical) {
    window.history.replaceState(null, '', ROUTE_HREFS[route.view]);
  }
  return route.view;
}

type SaveState = 'saving' | 'saved' | 'unsaved' | 'not-persisted';

/** Satu kartu laporan di layar: hasil impor sesi ini atau laporan tersimpan yang dimuat ulang. */
export interface ReportEntry {
  key: string;
  id: string;
  result: ImportResult;
  saveState: SaveState;
  duplicate?: boolean;
}

const VERDICT_META: Record<Verdict, { label: string; tone: StatusTone }> = {
  verified: { label: 'Verified', tone: 'ok' },
  mismatch: { label: 'Needs review', tone: 'warning' },
  unverified: { label: 'Needs review', tone: 'warning' },
  rejected: { label: 'Rejected', tone: 'danger' },
};

const SUMMARY_BUCKETS: { verdict: Verdict; title: string; tone: StatusTone }[] = [
  { verdict: 'verified', title: 'Verified', tone: 'ok' },
  { verdict: 'mismatch', title: 'Mismatch', tone: 'danger' },
  { verdict: 'unverified', title: 'Unverified', tone: 'warning' },
  { verdict: 'rejected', title: 'Rejected', tone: 'muted' },
];

const REJECTION_REASONS: Partial<Record<Warning['code'], string>> = {
  'ambiguous-variant': 'Ambiguous report variant',
  'encrypted-pdf': 'Password-protected PDF',
  'scanned-pdf': 'Scanned PDF with no text',
  'unknown-format': 'Unrecognized report format',
  'invalid-pdf': 'Damaged file or not a PDF',
  'amount-overflow': 'Amount exceeds the safe integer limit',
};

const ENTRY_TYPE_LABELS: Partial<Record<MutationEntryType, string>> = {
  transfer: 'Transfer',
  payment: 'Payment',
  interest: 'Interest',
  tax: 'Tax',
  topup: 'Top-up',
};

const SAVE_STATE_TITLES: Record<SaveState, string | undefined> = {
  saving: undefined,
  saved: 'Saved in this browser',
  unsaved: 'Not saved in this browser. These results will be lost when this page closes.',
  'not-persisted': 'This file has no transactions that can be saved.',
};

interface ValidationSummary {
  tone: 'ok' | 'warning' | 'danger';
  label: string;
}

function formatDisplayDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  if (!year || !month || !day) return isoDate;
  return `${day}/${month}/${year}`;
}

/** Nama blok pernyataan: nama subrekening/blok dari berkas, atau label varian untuk laporan satu blok. */
function statementName(statement: Statement): string {
  return statementDisplayName(statement);
}

function EntryTypeTag({ type }: { type?: MutationEntryType }) {
  const label = type ? ENTRY_TYPE_LABELS[type] : undefined;
  if (!type || !label) return null;
  return <span className={`entry-tag entry-tag-${type}`}>{label}</span>;
}

function countTransactions(result: ImportResult): number {
  return result.statements.reduce((total, statement) => total + statement.rows.length, 0);
}

function hasTransactions(result: ImportResult): boolean {
  return result.statements.some((statement) => statement.rows.length > 0);
}

function validationSummary(warnings: Warning[]): ValidationSummary | null {
  if (warnings.some((warning) => warning.code === 'balance-mismatch')) {
    return { tone: 'danger', label: 'Balance mismatch' };
  }
  if (
    warnings.some(
      (warning) => warning.code === 'total-mismatch' || warning.code === 'count-mismatch',
    )
  ) {
    return { tone: 'warning', label: 'Total mismatch' };
  }
  if (warnings.some((warning) => warning.code === 'balance-unverified')) {
    return { tone: 'warning', label: 'Balance unverified' };
  }
  if (warnings.some((warning) => warning.code === 'no-transactions')) return null;
  if (warnings.length > 0) return { tone: 'warning', label: 'Needs review' };
  return { tone: 'ok', label: 'Balance matches' };
}

function periodPhrase(period: StatementPeriod | undefined): string {
  const formatted = formatPeriod(period);
  return formatted === 'Not available' ? 'Period not available' : `Period ${formatted}`;
}

function cardPeriodPhrase(period: StatementPeriod | undefined): string {
  const formatted = formatBillingPeriod(period);
  return formatted === 'Not available' ? 'Period not available' : `Period ${formatted}`;
}

function metaLine(result: ImportResult): string {
  const parts: string[] = [];
  const statements = result.statements;
  const single = statements.length === 1 ? statements[0] : undefined;
  if (statements.length === 0) {
    parts.push('No transactions read');
    parts.push('Period not available');
  } else if (single?.billing !== undefined) {
    parts.push(`${single.provider} · Credit card · ${variantLabel(single.variant)}`);
    parts.push(cardPeriodPhrase(single.period));
    parts.push(`${countTransactions(result)} transactions`);
  } else if (statements.length > 1) {
    const providers = [...new Set(statements.map((statement) => statement.provider))];
    const variants = [...new Set(statements.map((statement) => variantLabel(statement.variant)))];
    const periods = [...new Set(statements.map((statement) => periodPhrase(statement.period)))];
    const isJenius = providers.length === 1 && providers[0] === 'Jenius';
    const isGoPay = providers.length === 1 && providers[0] === 'GoPay';
    if (isJenius) {
      parts.push('Jenius', 'Accounts', variants.join(', '));
    } else {
      parts.push(`${providers.join(', ')} · ${variants.join(', ')}`);
    }
    const accountCount = new Set(statements.map((statement) => statement.account).filter(Boolean))
      .size;
    const currencyCount = new Set(statements.map((statement) => statement.currency)).size;
    if (accountCount > 1) parts.push(`${accountCount} ${isGoPay ? 'wallets' : 'subaccounts'}`);
    if (currencyCount > 1) parts.push(`${currencyCount} currencies`);
    parts.push(periods.join(', '));
    parts.push(`${countTransactions(result)} transactions`);
  } else {
    const providers = [...new Set(statements.map((statement) => statement.provider))].join(', ');
    const variants = [
      ...new Set(statements.map((statement) => variantLabel(statement.variant))),
    ].join(', ');
    const bcaIdentity = single ? bcaAccountLabel(single) : null;
    parts.push(bcaIdentity ?? `${providers} · ${variants}`);
    const periods = [...new Set(statements.map((statement) => periodPhrase(statement.period)))];
    parts.push(periods.join(', '));
    parts.push(`${countTransactions(result)} transactions`);
  }
  if (result.pageCount !== undefined) parts.push(`${result.pageCount} pages`);
  return parts.join(' · ');
}

function dialogSubjectMeta(result: ImportResult): string {
  const statements = result.statements;
  const count = countTransactions(result);
  const single = statements.length === 1 ? statements[0] : undefined;
  if (single?.kind === 'estimate') {
    return `${single.provider} · Order history · ${count} orders`;
  }
  const total = `${count} transactions`;
  if (statements.length === 0) return total;
  const providers = [...new Set(statements.map((statement) => statement.provider))].join(', ');
  const variants = [
    ...new Set(statements.map((statement) => variantLabel(statement.variant))),
  ].join(', ');
  if (single?.billing !== undefined) {
    return `${providers} · Credit card · ${variants} · ${total}`;
  }
  const bcaIdentity = single ? bcaAccountLabel(single) : null;
  if (bcaIdentity) {
    return `${bcaIdentity} · ${total}`;
  }
  return `${providers} · ${variants} · ${total}`;
}

function rejectionReason(result: ImportResult): string {
  for (const warning of result.warnings) {
    const reason = REJECTION_REASONS[warning.code];
    if (reason) return reason;
  }
  if (result.status === 'locked') return 'Password-protected PDF';
  if (result.status === 'scan') return 'Scanned PDF with no text';
  if (result.status === 'unknown') return 'Unrecognized report format';
  if (result.status === 'invalid') return 'Damaged file or not a PDF';
  return 'Could not be read';
}

function StatusBadge({ verdict }: { verdict: Verdict }) {
  const meta = VERDICT_META[verdict];
  return (
    <span className={`status-badge status-${meta.tone}`} aria-label={`File status: ${meta.label}`}>
      <span className="status-dot" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

function SaveStateChip({ state }: { state: SaveState }) {
  const title = SAVE_STATE_TITLES[state];
  if (state === 'saving') {
    return (
      <span className="save-state save-state-saving" role="status">
        <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
      </span>
    );
  }
  if (state === 'saved') {
    return (
      <span className="save-state save-state-saved" title={title}>
        <CheckIcon size={13} /> Saved
      </span>
    );
  }
  if (state === 'unsaved') {
    return (
      <span className="save-state save-state-unsaved" title={title}>
        <WarningIcon size={12} /> Not saved
      </span>
    );
  }
  return (
    <span className="save-state save-state-muted" title={title}>
      Not saved to browser
    </span>
  );
}

type CardKind = 'purchase' | 'repayment' | 'interest' | 'fee';

const CARD_KIND_LABELS: Record<CardKind, string> = {
  purchase: 'Purchase',
  repayment: 'Repayment',
  interest: 'Interest',
  fee: 'Fee',
};

const CARD_BUCKETS: { kind: CardKind; label: string; tone: string }[] = [
  { kind: 'purchase', label: 'Purchase', tone: 'purchase' },
  { kind: 'repayment', label: 'Repayment', tone: 'repayment' },
  { kind: 'interest', label: 'Interest', tone: 'interest' },
  { kind: 'fee', label: 'Fee', tone: 'fee' },
];

function cardKindOf(row: Row): CardKind {
  if (
    row.entryType === 'purchase' ||
    row.entryType === 'repayment' ||
    row.entryType === 'interest' ||
    row.entryType === 'fee'
  ) {
    return row.entryType;
  }
  return row.kind === 'credit' ? 'repayment' : 'purchase';
}

function KindChip({ kind }: { kind: CardKind }) {
  return <span className={`kind-chip kind-${kind}`}>{CARD_KIND_LABELS[kind]}</span>;
}

function SourceCell({
  row,
  fileName,
  entryKey,
  locked,
  onOpenPage,
}: {
  row: Row;
  fileName: string;
  entryKey: string;
  locked: boolean;
  onOpenPage?: (entryKey: string, page: number) => void;
}) {
  return (
    <td className="cell-source">
      <span className="source-file">{fileName}</span>
      {row.pages.length > 0 ? (
        <span className="source-pages">
          {row.pages.map((page) => (
            <button
              key={page}
              type="button"
              className="source-page source-page-btn"
              aria-label={`Open page ${page} of ${fileName}`}
              title={
                locked
                  ? 'Wait for the current process to finish.'
                  : 'Choose the original PDF again to open this page'
              }
              disabled={locked || !onOpenPage}
              onClick={() => onOpenPage?.(entryKey, page)}
            >
              Page {page}
            </button>
          ))}
        </span>
      ) : (
        <span className="source-page source-page-static">Page unknown</span>
      )}
    </td>
  );
}

function CardBreakdown({ statement }: { statement: Statement }) {
  return (
    <div className="card-breakdown" aria-label="Credit card transaction breakdown">
      {CARD_BUCKETS.map((bucket) => {
        const rows = statement.rows.filter((row) => cardKindOf(row) === bucket.kind);
        const totalMinor = rows.reduce(
          (total, row) => total + BigInt(Math.abs(row.amount.minor)),
          0n,
        );
        return (
          <div key={bucket.kind} className={`bd-tile bd-tile-${bucket.tone}`}>
            <span className="bd-label">{bucket.label}</span>
            <span className="bd-value">
              {rows.length > 0 ? (
                formatMinor(totalMinor, statement.currency)
              ) : (
                <span className="dash" aria-label="none">
                  —
                </span>
              )}
            </span>
            <span className="bd-count">
              {rows.length > 0 ? `${rows.length} transactions` : 'No transactions'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function CardLedgerTable({
  rows,
  fileName,
  entryKey,
  locked,
  onOpenPage,
  caption,
  regionLabel,
}: {
  rows: Row[];
  fileName: string;
  entryKey: string;
  locked: boolean;
  onOpenPage?: (entryKey: string, page: number) => void;
  caption: string;
  regionLabel: string;
}) {
  return (
    <div className="table-scroll" role="region" aria-label={regionLabel} tabIndex={0}>
      <table className="ledger-table ledger-table--card">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Type</th>
            <th scope="col">Spending date</th>
            <th scope="col">Description</th>
            <th scope="col" className="num">
              Amount
            </th>
            <th scope="col" className="num">
              Balance
            </th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const kind = cardKindOf(row);
            const showPosted = row.postedDate !== undefined && row.postedDate !== row.date;
            return (
              <tr key={`${row.date}-${index}`}>
                <td className="cell-kind">
                  <KindChip kind={kind} />
                </td>
                <td className="cell-date">
                  <time dateTime={row.date}>{formatDisplayDate(row.date)}</time>
                  {showPosted && row.postedDate && (
                    <span className="date-sub">Posted {formatDisplayDate(row.postedDate)}</span>
                  )}
                </td>
                <td className="cell-desc">{row.description || 'No description'}</td>
                <td className={`num cell-nominal nominal-${row.kind}`}>
                  {formatSignedMoney(row.amount)}
                  {row.originalAmount && (
                    <span className="cell-origin">
                      Original {formatMoney(row.originalAmount)} ·{' '}
                      {row.exchangeRate
                        ? `rate ${formatMoney(row.exchangeRate)}`
                        : 'rate not available'}
                    </span>
                  )}
                </td>
                <td className="num cell-balance">
                  {row.balance ? (
                    formatMoney(row.balance)
                  ) : (
                    <span className="missing">Not available</span>
                  )}
                </td>
                <SourceCell
                  row={row}
                  fileName={fileName}
                  entryKey={entryKey}
                  locked={locked}
                  onOpenPage={onOpenPage}
                />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function LedgerTable({
  rows,
  fileName,
  entryKey,
  locked,
  onOpenPage,
  caption,
  regionLabel,
}: {
  rows: Row[];
  fileName: string;
  entryKey: string;
  locked: boolean;
  onOpenPage?: (entryKey: string, page: number) => void;
  caption: string;
  regionLabel: string;
}) {
  return (
    <div className="table-scroll" role="region" aria-label={regionLabel} tabIndex={0}>
      <table className="ledger-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Description</th>
            <th scope="col" className="num">
              Debit
            </th>
            <th scope="col" className="num">
              Credit
            </th>
            <th scope="col" className="num">
              Amount
            </th>
            <th scope="col" className="num">
              Balance
            </th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.date}-${index}`}>
              <td className="cell-date">
                <time dateTime={row.date}>{formatDisplayDate(row.date)}</time>
                {row.time && <span className="time-sub">{row.time}</span>}
              </td>
              <td className="cell-desc">
                <EntryTypeTag type={row.entryType} /> {row.description || 'No description'}
                {(row.paymentMethod || row.externalId) && (
                  <span className="desc-meta">
                    {row.paymentMethod && <span className="method-tag">{row.paymentMethod}</span>}
                    {row.externalId && <span className="id-sub">ID {row.externalId}</span>}
                  </span>
                )}
              </td>
              <td className="num cell-debit">
                {row.kind === 'debit' ? (
                  formatUnsignedMoney(row.amount)
                ) : (
                  <span className="dash" aria-label="tidak ada">
                    —
                  </span>
                )}
              </td>
              <td className="num cell-credit">
                {row.kind === 'credit' ? (
                  formatUnsignedMoney(row.amount)
                ) : (
                  <span className="dash" aria-label="tidak ada">
                    —
                  </span>
                )}
              </td>
              <td className={`num cell-nominal nominal-${row.kind}`}>
                {formatSignedMoney(row.amount)}
              </td>
              <td className="num cell-balance">
                {row.balance ? (
                  formatMoney(row.balance)
                ) : (
                  <span className="missing">Not available</span>
                )}
              </td>
              <SourceCell
                row={row}
                fileName={fileName}
                entryKey={entryKey}
                locked={locked}
                onOpenPage={onOpenPage}
              />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatementBlock({
  statement,
  fileName,
  entryKey,
  locked,
  onOpenPage,
}: {
  statement: Statement;
  fileName: string;
  entryKey: string;
  locked: boolean;
  onOpenPage?: (entryKey: string, page: number) => void;
}) {
  const blockWarnings = [...statement.warnings, ...validate(statement)];
  const validation = validationSummary(blockWarnings);
  const name = statementName(statement);
  const hasAccount = Boolean(statement.account || bcaAccountLabel(statement));
  const isCard = statement.billing !== undefined;
  const showBalanceFacts =
    !isCard || statement.openingBalance !== undefined || statement.closingBalance !== undefined;
  const billingPeriodText = formatBillingPeriod(statement.period);
  const caption = hasAccount
    ? `${name} transactions (${statement.currency}) from ${fileName}`
    : `Account transactions from ${fileName}`;
  const regionLabel = hasAccount
    ? `${name} ${statement.currency} transaction table`
    : `Account transaction table from ${fileName}`;
  return (
    <section
      className="statement statement-block"
      aria-label={`${name} ${statement.currency} transactions`}
    >
      <div className="statement-band">
        <div className="statement-id">
          <span className="statement-name">{name}</span>
          {isCard && statement.cardLast4 && (
            <span className="card-tail">{`•••• ${statement.cardLast4}`}</span>
          )}
          <span className="currency-chip">{statement.currency}</span>
          {validation && (
            <span className={`validation validation-${validation.tone}`}>
              {validation.tone === 'ok' ? <CheckIcon /> : <WarningIcon />}
              {validation.label}
            </span>
          )}
        </div>
        {isCard && (
          <dl className="statement-meta">
            <div className="fact">
              <dt>Statement date</dt>
              <dd>
                {statement.billing?.statementDate ? (
                  formatDisplayDate(statement.billing.statementDate)
                ) : (
                  <span className="missing">Not available</span>
                )}
              </dd>
            </div>
            <div className="fact">
              <dt>Due date</dt>
              <dd>
                {statement.billing?.dueDate ? (
                  formatDisplayDate(statement.billing.dueDate)
                ) : (
                  <span className="missing">Not available</span>
                )}
              </dd>
            </div>
            <div className="fact">
              <dt>Billing period</dt>
              <dd>
                {billingPeriodText === 'Not available' ? (
                  <span className="missing">Not available</span>
                ) : (
                  billingPeriodText
                )}
              </dd>
            </div>
          </dl>
        )}
        {showBalanceFacts && (
          <dl className="balance-facts">
            <div className="fact">
              <dt>Opening balance</dt>
              <dd>
                {statement.openingBalance ? formatMoney(statement.openingBalance) : 'Not available'}
              </dd>
            </div>
            <span className="fact-arrow" aria-hidden="true">
              →
            </span>
            <div className="fact">
              <dt>Closing balance</dt>
              <dd>
                {statement.closingBalance ? formatMoney(statement.closingBalance) : 'Not available'}
              </dd>
            </div>
          </dl>
        )}
        {isCard && <CardBreakdown statement={statement} />}
      </div>
      {statement.rows.length > 0 &&
        (isCard ? (
          <CardLedgerTable
            rows={statement.rows}
            fileName={fileName}
            entryKey={entryKey}
            locked={locked}
            onOpenPage={onOpenPage}
            caption={caption}
            regionLabel={regionLabel}
          />
        ) : (
          <LedgerTable
            rows={statement.rows}
            fileName={fileName}
            entryKey={entryKey}
            locked={locked}
            onOpenPage={onOpenPage}
            caption={caption}
            regionLabel={regionLabel}
          />
        ))}
      <WarningList warnings={blockWarnings} />
    </section>
  );
}

function WarningList({ warnings }: { warnings: Warning[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="warnings" aria-label="Review notes">
      <p className="warnings-title">
        <WarningIcon />
        Review notes
      </p>
      <ul>
        {warnings.map((warning, index) => (
          <li key={`${warning.code}-${index}`}>
            <span>{warning.message}</span>
            {warning.page !== undefined && <span className="page-chip">Page {warning.page}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface ResultCardProps {
  entry: ReportEntry;
  locked?: boolean;
  onRequestDelete?: (entryKey: string) => void;
  onOpenPage?: (entryKey: string, page: number) => void;
}

export function ResultCard({
  entry,
  locked = false,
  onRequestDelete,
  onOpenPage,
}: ResultCardProps) {
  const { result } = entry;
  const verdict = classifyResult(result);
  const meta = VERDICT_META[verdict];
  const statementsWithRows = result.statements.filter((statement) => statement.rows.length > 0);
  // Blok 0-baris tetap ditampilkan bila punya saldo atau peringatan (mis. subrekening pasif).
  const hasStatementDetails = (statement: Statement): boolean =>
    statement.rows.length > 0 ||
    statement.openingBalance !== undefined ||
    statement.closingBalance !== undefined ||
    statement.warnings.length > 0;
  const visibleStatements = result.statements.filter(hasStatementDetails);
  const reason = verdict === 'rejected' ? rejectionReason(result) : null;
  const showHint = statementsWithRows.length > 0;
  const currencyCount = new Set(visibleStatements.map((statement) => statement.currency)).size;

  return (
    <article
      className="result-card"
      aria-label={`Results for ${result.fileName}`}
      data-verdict={verdict}
      data-save-state={entry.saveState}
    >
      <header className="result-head">
        <span className="file-mark" aria-hidden="true">
          <FileIcon />
        </span>
        <div className="file-info">
          <h3>{result.fileName}</h3>
          <p className="file-meta">{metaLine(result)}</p>
          {entry.duplicate ? (
            <p className="card-hint card-hint-duplicate">
              <InfoIcon size={13} /> This file has already been imported.
            </p>
          ) : (
            showHint && (
              <p className="card-hint">
                <InfoIcon size={13} /> Source pages can be opened by choosing the original PDF
                again.
              </p>
            )
          )}
          {visibleStatements.length > 0 && currencyCount > 1 && (
            <p className="file-note">
              {currencyCount} currencies are shown in separate blocks and are not added together.
            </p>
          )}
        </div>
        <div className="result-status">
          <StatusBadge verdict={verdict} />
          {reason && <span className="status-reason">{reason}</span>}
          <SaveStateChip state={entry.saveState} />
        </div>
        <button
          type="button"
          className="sy-btn sy-btn--small sy-btn--danger-quiet card-delete"
          onClick={() => onRequestDelete?.(entry.key)}
          disabled={locked || !onRequestDelete}
          title={locked ? 'Wait for the current process to finish.' : undefined}
        >
          <TrashIcon size={14} />
          Delete report
        </button>
      </header>

      {visibleStatements.length > 0 ? (
        visibleStatements.map((statement, index) => (
          <StatementBlock
            key={`${statement.provider}-${statement.variant}-${statement.account ?? ''}-${statement.currency}-${index}`}
            statement={statement}
            fileName={result.fileName}
            entryKey={entry.key}
            locked={locked}
            onOpenPage={onOpenPage}
          />
        ))
      ) : (
        <div className="result-body">
          <div
            className={`notice notice-${meta.tone}`}
            role={verdict === 'rejected' ? 'alert' : 'status'}
          >
            <span className="notice-icon">
              {meta.tone === 'ok' ? <CheckIcon /> : <WarningIcon />}
            </span>
            <div>
              <strong>No transactions to show.</strong>
              {result.warnings.map((warning, index) => (
                <p key={`${warning.code}-${index}`}>{warning.message}</p>
              ))}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function CurrencyLines({ totals }: { totals: CurrencyTotal[] }) {
  if (totals.length === 0) return null;
  return (
    <ul className="summary-currencies">
      {totals.map((total) => (
        <li key={total.currency}>
          <span className="summary-currency-code">{total.currency}</span>
          <span>{total.transactions} transactions</span>
          <span>In {formatMinor(total.creditMinor, total.currency)}</span>
          <span>Out {formatMinor(total.debitMinor, total.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function BatchSummaryPanel({ summary }: { summary: BatchSummary }) {
  return (
    <section className="batch-summary sy-panel" aria-label="Import quality summary">
      {SUMMARY_BUCKETS.map(({ verdict, title, tone }) => {
        const bucket = summary[verdict];
        return (
          <article
            key={verdict}
            className={`summary-bucket summary-bucket-${tone}`}
            aria-label={`${title}: ${bucket.files} files`}
          >
            <header className="summary-bucket-head">
              <h3>{title}</h3>
              <span className="summary-files">{bucket.files} files</span>
            </header>
            {verdict === 'rejected' ? (
              <p className="summary-note">
                {bucket.files > 0
                  ? 'No transactions from these files are used.'
                  : 'No files were rejected.'}
              </p>
            ) : (
              <>
                <p className="summary-note">{bucket.transactions} transactions</p>
                <CurrencyLines totals={bucket.currencies} />
              </>
            )}
            {verdict === 'mismatch' && summary.discrepancies.length > 0 && (
              <ul className="summary-discrepancies" aria-label="Discrepancy details">
                {summary.discrepancies.map((discrepancy, index) => (
                  <li key={`${discrepancy.fileName}-${discrepancy.code}-${index}`}>
                    <strong>{discrepancy.fileName}</strong>
                    <span>Expected {formatMoney(discrepancy.expected)}</span>
                    <span>Recorded {formatMoney(discrepancy.actual)}</span>
                    {discrepancy.difference && (
                      <span>Difference {formatSignedMoney(discrepancy.difference)}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </article>
        );
      })}
    </section>
  );
}

export interface BatchResultsProps {
  entries: ReportEntry[];
  busy?: boolean;
  locked?: boolean;
  onRequestDelete?: (entryKey: string) => void;
  onOpenPage?: (entryKey: string, page: number) => void;
}

/** Daftar kartu laporan mutasi: ringkasan batch dihitung ulang dari entri yang tersisa. */
export function BatchResults({
  entries,
  busy = false,
  locked = false,
  onRequestDelete,
  onOpenPage,
}: BatchResultsProps) {
  const results = entries.map((entry) => entry.result);
  const summary = summarizeBatch(results);
  const summaryParts = [
    `${summary.files} files`,
    ...(summary.pages > 0 ? [`${summary.pages} pages`] : []),
  ];

  return (
    <>
      <div className="results-head">
        <div>
          <p className="eyebrow sy-eyebrow">READ RESULTS</p>
          <h2 id="results-heading" tabIndex={-1}>
            Transactions from your files
          </h2>
          <p className="results-count" aria-live="polite">
            {summaryParts.join(' · ')}
          </p>
        </div>
      </div>

      <BatchSummaryPanel summary={summary} />

      <div className="result-list">
        {entries.map((entry) => (
          <ResultCard
            key={entry.key}
            entry={entry}
            locked={locked}
            onRequestDelete={onRequestDelete}
            onOpenPage={onOpenPage}
          />
        ))}
      </div>

      {busy && (
        <div className="reading-inline" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          Reading files in this batch...
        </div>
      )}
    </>
  );
}

interface EstimateOrderView {
  row: Row;
  separated: boolean;
}

export interface EstimateCardProps {
  entry: ReportEntry;
  locked?: boolean;
  onRequestDelete?: (entryKey: string) => void;
  visibleOrders?: EstimateOrderView[];
  totalOrders?: number;
}

/** Kartu satu berkas riwayat pesanan Gojek; selalu di luar total terverifikasi. */
export function EstimateCard({
  entry,
  locked = false,
  onRequestDelete,
  visibleOrders,
  totalOrders,
}: EstimateCardProps) {
  const { result } = entry;
  const allOrders = result.statements[0]?.rows ?? [];
  const orders: EstimateOrderView[] =
    visibleOrders ?? allOrders.map((row) => ({ row, separated: false }));
  const orderCount = orders.length;
  const totalCount = totalOrders ?? orderCount;
  const metaParts = [
    'Gojek',
    'Order history',
    visibleOrders !== undefined && orderCount !== totalCount
      ? `${orderCount} of ${totalCount} orders are still estimates`
      : `${orderCount} orders`,
  ];
  if (result.pageCount !== undefined) metaParts.push(`${result.pageCount} pages`);
  return (
    <article
      className="estimate-card"
      aria-label={`Gojek order estimates from ${result.fileName}`}
      data-save-state={entry.saveState}
    >
      <header className="estimate-head">
        <span className="file-mark" aria-hidden="true">
          <ReceiptIcon />
        </span>
        <div className="file-info">
          <h3>{result.fileName}</h3>
          <p className="file-meta">{metaParts.join(' · ')}</p>
          {entry.duplicate && (
            <p className="card-hint card-hint-duplicate">
              <InfoIcon size={13} /> This file has already been imported.
            </p>
          )}
        </div>
        <div className="result-status">
          <SaveStateChip state={entry.saveState} />
        </div>
        <button
          type="button"
          className="sy-btn sy-btn--small sy-btn--danger-quiet card-delete"
          onClick={() => onRequestDelete?.(entry.key)}
          disabled={locked || !onRequestDelete}
          title={locked ? 'Wait for the current process to finish.' : undefined}
        >
          <TrashIcon size={14} />
          Delete report
        </button>
      </header>

      {orders.length > 0 ? (
        <div
          className="table-scroll"
          role="region"
          aria-label={`Gojek order estimate table from ${result.fileName}`}
          tabIndex={0}
        >
          <table className="estimate-table">
            <caption className="sr-only">
              Gojek order estimates from {result.fileName}, not included in verified totals
            </caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Service</th>
                <th scope="col">Method</th>
                <th scope="col">Order no.</th>
                <th scope="col" className="num">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.map(({ row, separated }, index) => (
                <tr key={`${row.date}-${row.externalId ?? index}`}>
                  <td className="estimate-time">{formatOrderTime(row.date, row.time)}</td>
                  <td className="estimate-service">
                    {row.service ?? <span className="missing">Not available</span>}
                    {separated && (
                      <span className="estimate-separated-note">
                        Flagged separately from the GoPay payment
                      </span>
                    )}
                  </td>
                  <td className="estimate-method">
                    {row.paymentMethod ?? <span className="missing">Not available</span>}
                  </td>
                  <td className="estimate-order">
                    {row.externalId ?? <span className="missing">Not available</span>}
                  </td>
                  <td className="estimate-total">{formatUnsignedMoney(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="result-body">
          <div className="notice notice-muted" role="status">
            <span className="notice-icon">
              <InfoIcon size={18} />
            </span>
            <div>
              <strong>This file has no Gojek orders to show.</strong>
            </div>
          </div>
        </div>
      )}
      <WarningList warnings={result.warnings} />
    </article>
  );
}

export interface EstimatesSectionProps {
  entries: ReportEntry[];
  locked?: boolean;
  onRequestDelete?: (entryKey: string) => void;
  matchingAnalysis?: MatchingAnalysis;
}

/** Seksi "Perkiraan pesanan Gojek": terpisah visual dan data dari total terverifikasi. */
export function EstimatesSection({
  entries,
  locked = false,
  onRequestDelete,
  matchingAnalysis,
}: EstimatesSectionProps) {
  const hasMatching = matchingAnalysis !== undefined;
  const estimateByEvidence = new Map<string, EstimateOrder>();
  for (const item of matchingAnalysis?.estimates ?? []) {
    const id = item.event.evidence[0]?.id;
    if (id) estimateByEvidence.set(id, item);
  }
  const summary = summarizeEstimates(entries.map((entry) => entry.result));
  const prepared = entries.map((entry) => {
    if (!hasMatching) {
      return {
        entry,
        visibleOrders: undefined as EstimateOrderView[] | undefined,
        totalOrders: undefined as number | undefined,
      };
    }
    const visibleOrders: EstimateOrderView[] = [];
    entry.result.statements.forEach((statement, statementIndex) => {
      if (statement.kind !== 'estimate') return;
      statement.rows.forEach((row, rowIndex) => {
        const estimate = estimateByEvidence.get(evidenceId(entry.key, statementIndex, rowIndex));
        if (estimate) visibleOrders.push({ row, separated: estimate.separated });
      });
    });
    return {
      entry,
      visibleOrders,
      totalOrders: countTransactions(entry.result),
    };
  });
  const visibleOrderCount = hasMatching
    ? prepared.reduce((total, item) => total + (item.visibleOrders?.length ?? 0), 0)
    : summary.orders;
  const totalOrderCount = hasMatching
    ? prepared.reduce((total, item) => total + (item.totalOrders ?? 0), 0)
    : summary.orders;
  const visibleReportCount = hasMatching
    ? prepared.filter((item) => (item.visibleOrders?.length ?? 0) > 0).length
    : summary.reports;
  const visibleCurrencies = (() => {
    if (!hasMatching) return summary.currencies;
    const totals = new Map<string, bigint>();
    for (const item of prepared) {
      for (const order of item.visibleOrders ?? []) {
        const currency = order.row.amount.currency;
        totals.set(
          currency,
          (totals.get(currency) ?? 0n) + BigInt(Math.abs(order.row.amount.minor)),
        );
      }
    }
    return [...totals.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, totalMinor]) => ({ currency, totalMinor, orders: 0 }));
  })();
  const countLabel = !hasMatching
    ? `${summary.orders} orders · ${summary.reports} reports`
    : visibleOrderCount === 0
      ? `${totalOrderCount} orders already matched · ${prepared.length} reports`
      : visibleOrderCount < totalOrderCount
        ? `${visibleOrderCount} of ${totalOrderCount} orders are still estimates · ${visibleReportCount} reports`
        : `${visibleOrderCount} orders · ${prepared.length} reports`;

  return (
    <section className="estimates-section" aria-labelledby="estimates-heading">
      <div className="estimates-head">
        <div>
          <p className="eyebrow sy-eyebrow">OUTSIDE VERIFIED TOTALS</p>
          <h2 id="estimates-heading" tabIndex={-1}>
            Gojek order estimates
          </h2>
        </div>
        <div className="estimates-meta">
          <span className="badge-estimate">
            <span aria-hidden="true">≈</span> Estimate
          </span>
          <p className="estimates-count">{countLabel}</p>
          {visibleCurrencies.map((total) => (
            <p key={total.currency} className="estimates-total">
              Estimate total {formatMinor(total.totalMinor, total.currency)} (outside verified
              totals)
            </p>
          ))}
        </div>
      </div>
      <p className="estimates-lead">
        Orders from Gojek history without matching payment evidence in a bank or wallet statement.
        Amounts here are not included in verified totals.
      </p>
      <div className="estimate-list">
        {prepared.map(({ entry, visibleOrders, totalOrders }) =>
          hasMatching && (visibleOrders?.length ?? 0) === 0 ? (
            <div key={entry.key} className="estimate-matched-note">
              <div className="estimate-matched-info">
                <strong className="estimate-matched-file">{entry.result.fileName}</strong>
                <p>
                  All {totalOrders ?? 0} orders in this file match a GoPay payment. Details are in
                  Transactions.
                </p>
              </div>
              <button
                type="button"
                className="sy-btn sy-btn--small sy-btn--danger-quiet card-delete"
                onClick={() => onRequestDelete?.(entry.key)}
                disabled={locked || !onRequestDelete}
                title={locked ? 'Wait for the current process to finish.' : undefined}
              >
                <TrashIcon size={14} />
                Delete report
              </button>
            </div>
          ) : (
            <EstimateCard
              key={entry.key}
              entry={entry}
              locked={locked}
              onRequestDelete={onRequestDelete}
              {...(visibleOrders !== undefined ? { visibleOrders } : {})}
              {...(totalOrders !== undefined ? { totalOrders } : {})}
            />
          ),
        )}
      </div>
      <p className="estimate-privacy">
        <LockIcon size={13} /> Pickup and destination addresses are neither stored nor displayed.
      </p>
    </section>
  );
}

type FailureVariant = 'quota' | 'other';

function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

/** Fokus tujuan setelah kartu dihapus: judul mutasi, judul perkiraan, atau panel tersimpan. */
function focusTargetAfterDelete(entries: ReportEntry[]): string {
  if (entries.some((entry) => !isEstimateResult(entry.result))) return 'results-heading';
  if (entries.some((entry) => isEstimateResult(entry.result))) return 'estimates-heading';
  return 'storage-title';
}

export default function App() {
  const storeRef = useRef<RekonStore | null>(null);
  if (!storeRef.current) storeRef.current = createStore();
  const store = storeRef.current;

  const [entries, setEntries] = useState<ReportEntry[]>([]);
  const entriesRef = useRef<ReportEntry[]>([]);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>('loading');
  const statusRef = useLatestRef(storageStatus);
  const [lastSavedAt, setLastSavedAt] = useState<string | undefined>(undefined);
  const [rules, setRules] = useState<Rules>(emptyRules);
  const rulesRef = useRef<Rules>(emptyRules());
  const [view, setView] = useState<AppView>(() => readInitialView() ?? 'laporan');
  const [txMode, setTxMode] = useState<TxMode>(() =>
    typeof window !== 'undefined' && readViewFromPath() === 'transaksi'
      ? readTxModeFromSearch()
      : 'table',
  );
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [txKindFilter, setTxKindFilter] = useState<KindFilter>('semua');
  const [selectedFlowLinkId, setSelectedFlowLinkId] = useState<string | null>(null);
  const [reviewFocusRequest, setReviewFocusRequest] = useState<'transfer' | null>(null);
  const keepTxKindRef = useRef(false);
  const [busyDecision, setBusyDecision] = useState<DecisionBusy | null>(null);
  const busyDecisionRef = useLatestRef(busyDecision);
  const [decisionErrors, setDecisionErrors] = useState<Record<string, string | undefined>>({});
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useLatestRef(retrying);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useLatestRef(deleting);
  const [dragging, setDragging] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const [deleteTargetKey, setDeleteTargetKey] = useState<string | null>(null);
  const [forgetTargetId, setForgetTargetId] = useState<string | null>(null);
  const [forgetError, setForgetError] = useState<string | null>(null);
  const [ruleDeleteTargetId, setRuleDeleteTargetId] = useState<string | null>(null);
  const [ruleDeleteError, setRuleDeleteError] = useState<string | null>(null);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [quota, setQuota] = useState<{
    variant: FailureVariant;
    unsavedCount: number;
  } | null>(null);
  const [sourceRequest, setSourceRequest] = useState<{
    entryKey: string;
    page: number;
  } | null>(null);

  const sessionRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusRef = useRef<string | null>(null);
  const pendingPickerFocusRef = useRef(false);
  const pendingNavFocusRef = useRef(false);
  const pendingReviewFocusRef = useRef(false);
  const firstViewRenderRef = useRef(true);
  const dropzoneRef = useRef<HTMLButtonElement | null>(null);
  const locked = busy || retrying || deleting || storageStatus === 'loading';
  const lockedRef = useLatestRef(locked);
  const eventsAnalysis = analyzeEvents(entries, rules);
  const matchingAnalysis = analyzeMatching(entries, rules, eventsAnalysis.events);
  const canonicalEvents = applyMatchesToEvents(eventsAnalysis.events, matchingAnalysis);
  const ownershipAnalysis = analyzeOwnership(canonicalEvents, rules);

  const updateEntries = (updater: (previous: ReportEntry[]) => ReportEntry[]): ReportEntry[] => {
    const next = updater(entriesRef.current);
    entriesRef.current = next;
    setEntries(next);
    return next;
  };

  const updateStorageStatus = (status: StorageStatus): void => {
    statusRef.current = status;
    setStorageStatus(status);
  };

  // Muat laporan tersimpan saat halaman dibuka.
  useEffect(() => {
    let cancelled = false;
    store
      .load()
      .then((data) => {
        if (cancelled) return;
        statusRef.current = 'ready';
        setStorageStatus('ready');
        setLastSavedAt(data.lastSavedAt);
        rulesRef.current = data.rules;
        setRules(data.rules);
        const loaded: ReportEntry[] = data.reports.map((report) => ({
          key: report.id,
          id: report.id,
          result: report.result,
          saveState: 'saved',
        }));
        // Jangan menimpa hasil yang mungkin sudah masuk selama pemuatan awal.
        const merged = mergeEntriesByKey(loaded, entriesRef.current);
        entriesRef.current = merged;
        setEntries(merged);
      })
      .catch(() => {
        if (!cancelled) updateStorageStatus('unavailable');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  // Pindahkan fokus setelah dialog hapus selesai dan kartu yang dituju sudah hilang.
  useEffect(() => {
    const targetId = pendingFocusRef.current;
    if (!targetId || locked) return;
    pendingFocusRef.current = null;
    document.getElementById(targetId)?.focus();
  }, [entries, locked]);

  // Navigasi path bersih: tautan internal ditangani tanpa reload, Back/Forward lewat popstate.
  useEffect(() => {
    const applyLocationView = (): void => {
      const next = readViewFromPath();
      const nextTxMode = next === 'transaksi' ? readTxModeFromSearch() : 'table';
      setView(next);
      setTxMode(nextTxMode);
      if (next === 'transaksi' && !keepTxKindRef.current) setTxKindFilter('semua');
      if (next !== 'tinjauan') setReviewFocusRequest(null);
      keepTxKindRef.current = false;
      pendingNavFocusRef.current = true;
      pendingReviewFocusRef.current = false;
    };
    const handleClick = (event: MouseEvent): void => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
      const rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:')) return;
      const nextUrl = new URL(anchor.href, window.location.href);
      if (nextUrl.origin !== window.location.origin) return;
      if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') return;
      event.preventDefault();
      if (
        nextUrl.pathname !== window.location.pathname ||
        nextUrl.search !== window.location.search ||
        nextUrl.hash !== window.location.hash
      ) {
        window.history.pushState(null, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
        applyLocationView();
      }
    };
    window.addEventListener('popstate', applyLocationView);
    document.addEventListener('click', handleClick);
    return () => {
      window.removeEventListener('popstate', applyLocationView);
      document.removeEventListener('click', handleClick);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const initial = firstViewRenderRef.current;
    firstViewRenderRef.current = false;
    document.title =
      view === 'ringkasan'
        ? 'Monthly overview - Rekon'
        : view === 'peta'
          ? 'Cashflow - Rekon'
          : view === 'tinjauan'
            ? 'Reviews - Rekon'
            : view === 'transaksi'
              ? 'Transactions - Rekon'
              : 'Reports - Rekon';
    if (!initial && pendingNavFocusRef.current) {
      pendingNavFocusRef.current = false;
      document
        .getElementById(
          view === 'ringkasan'
            ? 'home-heading'
            : view === 'peta'
              ? 'peta-heading'
              : view === 'tinjauan'
                ? 'tinjauan-heading'
                : view === 'transaksi'
                  ? 'transaksi-heading'
                  : 'laporan-heading',
        )
        ?.focus();
    }
  }, [view]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.add('sinyal-mode');
    return () => {
      document.body.classList.remove('sinyal-mode');
    };
  }, []);

  useEffect(() => {
    if (view !== 'laporan' || !pendingPickerFocusRef.current || storageStatus === 'loading') return;
    pendingPickerFocusRef.current = false;
    dropzoneRef.current?.scrollIntoView({ block: 'center' });
    dropzoneRef.current?.focus();
  }, [view, storageStatus]);

  useEffect(() => {
    if (view === 'tinjauan') {
      if (!pendingReviewFocusRef.current || locked || busyDecision !== null) return;
      pendingReviewFocusRef.current = false;
      const selector =
        '.tinjauan-view .review-card .review-primary:not([disabled]), .tinjauan-view .sy-empty-state .sy-btn--primary';
      document.querySelector<HTMLElement>(selector)?.focus();
      return;
    }
    if (view !== 'transaksi' || txMode !== 'decisions') {
      pendingReviewFocusRef.current = false;
      return;
    }
    if (!pendingReviewFocusRef.current || locked || busyDecision !== null) return;
    pendingReviewFocusRef.current = false;
    const panel = document.querySelector<HTMLElement>('#transactions-panel-decision .review-panel');
    const target =
      panel?.querySelector<HTMLElement>(
        '.review-card .review-primary:not([disabled]), .sy-empty-state .sy-btn--primary, .resolved-undo:not([disabled])',
      ) ??
      document.querySelector<HTMLElement>(
        '#transactions-panel-decision [role="tab"][aria-selected="true"]',
      );
    target?.focus();
  }, [
    view,
    txMode,
    locked,
    busyDecision,
    eventsAnalysis.candidates.length,
    eventsAnalysis.resolved.length,
    matchingAnalysis.candidates.length,
    matchingAnalysis.resolved.length,
    ownershipAnalysis.candidates.length,
    ownershipAnalysis.resolved.length,
  ]);

  const saveRulesChange = async (
    nextRules: Rules,
    key: string,
    action: DecisionBusy['action'],
  ): Promise<boolean> => {
    if (busyDecisionRef.current) return false;
    setBusyDecision({ key, action });
    setDecisionErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
    try {
      if (statusRef.current !== 'unavailable') {
        await store.saveRules(nextRules);
      }
    } catch (error) {
      if (!(error instanceof StoreError) || error.code !== 'unavailable') {
        const message = 'Decision not saved. Previous data is still in use. Try again.';
        setDecisionErrors((previous) => ({ ...previous, [key]: message }));
        setLiveMessage(message);
        setBusyDecision(null);
        return false;
      }
      updateStorageStatus('unavailable');
    }
    rulesRef.current = nextRules;
    setRules(nextRules);
    setBusyDecision(null);
    return true;
  };

  const undoDedupe = async (key: string): Promise<void> => {
    if (busyDecisionRef.current) return;
    const saved = await saveRulesChange(withoutDedupeDecision(rulesRef.current, key), key, 'undo');
    if (!saved) return;
    setToast(null);
    setLiveMessage('Decision undone. The item is back in Needs decision.');
    pendingReviewFocusRef.current = true;
  };

  const decideDedupe = async (key: string, decision: 'merge' | 'separate'): Promise<void> => {
    if (busyDecisionRef.current || lockedRef.current) return;
    const nextRules = withDedupeDecision(rulesRef.current, key, decision, new Date().toISOString());
    const saved = await saveRulesChange(nextRules, key, decision);
    if (!saved) return;
    const message =
      decision === 'merge'
        ? 'Transactions merged. All source evidence is available.'
        : 'Both transactions stay separate.';
    setLiveMessage(message);
    setToast({
      message,
      actionLabel: 'Undo',
      onAction: () => {
        setToast(null);
        void undoDedupe(key);
      },
    });
    pendingReviewFocusRef.current = true;
  };

  const undoMatch = async (key: string): Promise<void> => {
    if (busyDecisionRef.current) return;
    const saved = await saveRulesChange(withoutMatchDecision(rulesRef.current, key), key, 'undo');
    if (!saved) return;
    setToast(null);
    setLiveMessage('Decision undone. The item is back in Needs decision.');
    pendingReviewFocusRef.current = true;
  };

  const decideMatch = async (key: string, decision: 'confirmed' | 'separated'): Promise<void> => {
    if (busyDecisionRef.current || lockedRef.current) return;
    const nextRules = withMatchDecision(rulesRef.current, key, decision, new Date().toISOString());
    const action = decision === 'confirmed' ? 'confirm' : 'separate';
    const saved = await saveRulesChange(nextRules, key, action);
    if (!saved) return;
    const message =
      decision === 'confirmed'
        ? 'Payment and order matched. Spending is counted once.'
        : 'Payment and order separated.';
    setLiveMessage(message);
    setToast({
      message,
      actionLabel: 'Undo',
      onAction: () => {
        setToast(null);
        void undoMatch(key);
      },
    });
    pendingReviewFocusRef.current = true;
  };

  const undoTransfer = async (key: string): Promise<boolean> => {
    if (busyDecisionRef.current) return false;
    const saved = await saveRulesChange(
      withoutTransferDecision(rulesRef.current, key),
      key,
      'undo',
    );
    if (!saved) return false;
    setToast(null);
    setLiveMessage('Decision undone. The item is back in Needs decision.');
    pendingReviewFocusRef.current = true;
    return true;
  };

  const decideTransfer = async (key: string, decision: TransferDecision): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const nextRules = withTransferDecision(
      rulesRef.current,
      key,
      decision,
      new Date().toISOString(),
    );
    const action = decision === 'internal-once' ? 'once' : 'not-internal';
    const saved = await saveRulesChange(nextRules, key, action);
    if (!saved) return false;
    const message =
      decision === 'internal-once'
        ? 'Transfer marked as an Internal transfer.'
        : 'Transfer marked as not internal.';
    setLiveMessage(message);
    setToast({
      message,
      actionLabel: 'Undo',
      onAction: () => {
        setToast(null);
        void undoTransfer(key);
      },
    });
    pendingReviewFocusRef.current = true;
    return true;
  };

  const forgetRememberedAccount = async (ruleId: string): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const nextRules = withoutRememberedAccount(rulesRef.current, ruleId);
    const saved = await saveRulesChange(nextRules, ruleId, 'undo');
    if (!saved) return false;
    setToast(null);
    setLiveMessage(
      'Destination account forgotten. Transfers that depended on it need review again.',
    );
    pendingReviewFocusRef.current = true;
    return true;
  };

  const rememberTransfer = async (candidate: TransferCandidate): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const decidedAt = new Date().toISOString();
    const nextRules = withRememberedAccount(rulesRef.current, candidate, decidedAt);
    if (nextRules === rulesRef.current) return false;
    const saved = await saveRulesChange(nextRules, candidate.id, 'remember');
    if (!saved) return false;
    const updatedOwnership = analyzeOwnership(canonicalEvents, nextRules);
    const rule = updatedOwnership.rememberedAccounts.find(
      (item) => item.identityKey === candidate.destinationKey,
    );
    const movedCount = rule?.affectedEventIds.length ?? 1;
    const message = `Destination account remembered. ${movedCount} ${movedCount === 1 ? 'transfer was' : 'transfers were'} marked as Internal transfers.`;
    setLiveMessage(message);
    setToast({
      message,
      actionLabel: 'Undo',
      onAction: () => {
        setToast(null);
        void forgetRememberedAccount(rule?.id ?? candidate.destinationKey);
      },
    });
    pendingReviewFocusRef.current = true;
    return true;
  };

  const forgetTarget = forgetTargetId
    ? (ownershipAnalysis.rememberedAccounts.find((item) => item.id === forgetTargetId) ?? null)
    : null;

  const requestForgetAccount = (ruleId: string): void => {
    if (lockedRef.current) return;
    setForgetError(null);
    setForgetTargetId(ruleId);
  };

  const cancelForgetAccount = (): void => {
    if (busyDecisionRef.current?.action === 'undo') return;
    setForgetTargetId(null);
    setForgetError(null);
  };

  const confirmForgetAccount = async (): Promise<void> => {
    const target = forgetTarget;
    if (!target || busyDecisionRef.current) return;
    setForgetError(null);
    const saved = await forgetRememberedAccount(target.id);
    if (saved) {
      setForgetTargetId(null);
      return;
    }
    setForgetError('Destination account was not forgotten. Data is unchanged. Try again.');
  };

  const undoRulesSnapshot = async (previous: Rules, key: string): Promise<boolean> => {
    if (busyDecisionRef.current) return false;
    const saved = await saveRulesChange(previous, key, 'undo');
    if (!saved) return false;
    setToast(null);
    setLiveMessage('Change undone. Previous data is in use again.');
    return true;
  };

  const commitRulesChange = async (
    previous: Rules,
    next: Rules,
    key: string,
    action: DecisionBusy['action'],
    message: string,
    withUndo: boolean,
  ): Promise<boolean> => {
    const saved = await saveRulesChange(next, key, action);
    if (!saved) return false;
    setLiveMessage(message);
    if (withUndo) {
      setToast({
        message,
        actionLabel: 'Undo',
        onAction: () => {
          setToast(null);
          void undoRulesSnapshot(previous, key);
        },
      });
    } else {
      setToast({ message });
    }
    return true;
  };

  const saveCategoryCorrectionFor = async (
    eventId: string,
    categoryId: string,
  ): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const previous = rulesRef.current;
    const next = saveCategoryCorrection(previous, eventId, categoryId);
    if (next === previous) return false;
    return commitRulesChange(
      previous,
      next,
      eventId,
      'category',
      'Category saved for this transaction.',
      true,
    );
  };

  const removeCategoryCorrectionFor = async (eventId: string): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const previous = rulesRef.current;
    const next = removeCategoryCorrection(previous, eventId);
    const event = canonicalEvents.find((item) => item.id === eventId);
    const resolved = event ? resolveCategory(event, next) : null;
    const message =
      resolved?.source === 'merchant-rule' && event
        ? `Transaction correction removed. Category follows the merchant rule "${merchantLabelFor(event) ?? ''}".`
        : 'Transaction correction removed. Default category in use.';
    return commitRulesChange(previous, next, eventId, 'category', message, true);
  };

  const saveMerchantRuleFor = async (eventId: string, categoryId: string): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const event = canonicalEvents.find((item) => item.id === eventId);
    if (!event) return false;
    const previous = rulesRef.current;
    const next = saveMerchantRule(previous, event, categoryId, new Date().toISOString());
    if (next === previous) return false;
    const key = merchantKeyFor(event);
    const rule = key ? next.merchantRules.find((item) => item.merchantKey === key) : undefined;
    const nextOwnership = analyzeOwnership(canonicalEvents, next);
    const usage = rule
      ? (countMerchantRuleUsage(canonicalEvents, next, nextOwnership)[rule.id] ?? 0)
      : 0;
    const others = Math.max(0, usage - 1);
    const message = `Merchant rule saved in this browser.${others > 0 ? ` ${others} other ${others === 1 ? 'transaction was' : 'transactions were'} updated too.` : ''}`;
    return commitRulesChange(previous, next, eventId, 'merchant', message, true);
  };

  const removeMerchantRuleFor = async (ruleId: string): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const previous = rulesRef.current;
    const next = removeMerchantRule(previous, ruleId);
    const saved = await saveRulesChange(next, ruleId, 'undo');
    if (!saved) return false;
    setToast(null);
    setLiveMessage('Merchant rule deleted.');
    return true;
  };

  const saveProjectTagFor = async (eventId: string, tagName: string | null): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const previous = rulesRef.current;
    const next = saveProjectTag(previous, eventId, tagName);
    const canonicalTag = projectTagFor(next, eventId);
    const message = canonicalTag
      ? `Project tag "${canonicalTag}" saved for this transaction.`
      : 'Project tag removed from this transaction.';
    return commitRulesChange(previous, next, eventId, 'tag', message, false);
  };

  const ruleDeleteTarget = ruleDeleteTargetId
    ? ((rules.merchantRules ?? []).find((item) => item.id === ruleDeleteTargetId) ?? null)
    : null;
  const ruleDeleteUsage = ruleDeleteTarget
    ? (countMerchantRuleUsage(canonicalEvents, rules, ownershipAnalysis)[ruleDeleteTarget.id] ?? 0)
    : 0;
  const ruleDeleteSubject = ruleDeleteTarget
    ? `${ruleDeleteTarget.merchantLabel} → ${categoryLabel(ruleDeleteTarget.categoryId)}`
    : '';

  const requestRuleDelete = (ruleId: string): void => {
    if (lockedRef.current) return;
    setRuleDeleteError(null);
    setRuleDeleteTargetId(ruleId);
  };

  const cancelRuleDelete = (): void => {
    if (busyDecisionRef.current?.action === 'undo') return;
    setRuleDeleteTargetId(null);
    setRuleDeleteError(null);
  };

  const confirmRuleDelete = async (): Promise<void> => {
    const target = ruleDeleteTarget;
    if (!target || busyDecisionRef.current) return;
    setRuleDeleteError(null);
    const saved = await removeMerchantRuleFor(target.id);
    if (saved) {
      setRuleDeleteTargetId(null);
      return;
    }
    setRuleDeleteError('Merchant rule was not deleted. Data is unchanged. Try again.');
  };

  const attemptSave = async (
    entry: ReportEntry,
  ): Promise<
    { ok: true; savedAt: string } | { ok: false; variant: FailureVariant | 'unavailable' }
  > => {
    const importedAt = new Date().toISOString();
    try {
      await store.saveReport(createStoredReport(entry.result, importedAt));
      return { ok: true, savedAt: importedAt };
    } catch (error) {
      if (error instanceof StoreError) {
        if (error.code === 'unavailable') return { ok: false, variant: 'unavailable' };
        if (error.code === 'quota') return { ok: false, variant: 'quota' };
      }
      return { ok: false, variant: 'other' };
    }
  };

  const retryUnsaved = async (): Promise<void> => {
    if (retryingRef.current) return;
    const pending = entriesRef.current.filter((entry) => entry.saveState === 'unsaved');
    if (pending.length === 0) return;
    retryingRef.current = true;
    setRetrying(true);
    let savedCount = 0;
    let failureVariant: FailureVariant | null = null;

    for (const pendingEntry of pending) {
      if (!entriesRef.current.some((entry) => entry.key === pendingEntry.key)) continue;
      updateEntries((previous) =>
        previous.map((entry) =>
          entry.key === pendingEntry.key ? { ...entry, saveState: 'saving' } : entry,
        ),
      );
      const outcome = await attemptSave(pendingEntry);
      if (outcome.ok) {
        savedCount += 1;
        setLastSavedAt(outcome.savedAt);
        updateEntries((previous) =>
          previous.map((entry) =>
            entry.key === pendingEntry.key ? { ...entry, saveState: 'saved' } : entry,
          ),
        );
      } else if (outcome.variant === 'unavailable') {
        updateStorageStatus('unavailable');
        updateEntries((previous) =>
          previous.map((entry) =>
            entry.key === pendingEntry.key ? { ...entry, saveState: 'not-persisted' } : entry,
          ),
        );
      } else {
        failureVariant = outcome.variant;
        updateEntries((previous) =>
          previous.map((entry) =>
            entry.key === pendingEntry.key ? { ...entry, saveState: 'unsaved' } : entry,
          ),
        );
      }
    }

    retryingRef.current = false;
    setRetrying(false);
    const remaining = entriesRef.current.filter((entry) => entry.saveState === 'unsaved').length;
    if (remaining > 0 && failureVariant) {
      setQuota({ variant: failureVariant, unsavedCount: remaining });
      if (savedCount > 0) {
        setLiveMessage(
          `${savedCount} ${savedCount === 1 ? 'report' : 'reports'} saved, ${remaining} not saved yet.`,
        );
      }
    } else if (savedCount > 0) {
      setLiveMessage(
        `${savedCount} ${savedCount === 1 ? 'report' : 'reports'} saved in this browser.`,
      );
    }
  };

  const handleFiles = async (fileList: FileList | File[] | null): Promise<void> => {
    if (!fileList) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;
    if (lockedRef.current) return;

    const session = sessionRef.current + 1;
    sessionRef.current = session;
    setGlobalError(null);
    setBusy(true);

    try {
      let savedInBatch = 0;
      let duplicateInBatch = 0;
      let failureVariant: FailureVariant | null = null;

      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        if (!file) continue;
        const [result] = await readBatch([file]);
        if (sessionRef.current !== session) return;
        if (!result) continue;

        const id = result.fingerprint ?? `tanpa-sidik-${index}`;
        const savable = hasTransactions(result) && Boolean(result.fingerprint);
        const existing = savable
          ? entriesRef.current.find((entry) => entry.id === id && hasTransactions(entry.result))
          : undefined;

        if (existing) {
          duplicateInBatch += 1;
          updateEntries((previous) =>
            previous.map((entry) =>
              entry.key === existing.key ? { ...entry, duplicate: true } : entry,
            ),
          );
          continue;
        }

        const storageUnavailable = statusRef.current === 'unavailable';
        const canSave = savable && !storageUnavailable;
        const key = canSave ? id : `sesi-${session}-${index}`;
        const entry: ReportEntry = {
          key,
          id,
          result,
          saveState: canSave ? 'saving' : 'not-persisted',
        };
        updateEntries((previous) => [...previous, entry]);
        if (!canSave) continue;

        const outcome = await attemptSave(entry);
        if (sessionRef.current !== session) return;
        if (outcome.ok) {
          savedInBatch += 1;
          setLastSavedAt(outcome.savedAt);
          if (statusRef.current === 'loading') updateStorageStatus('ready');
          updateEntries((previous) =>
            previous.map((item) => (item.key === key ? { ...item, saveState: 'saved' } : item)),
          );
        } else if (outcome.variant === 'unavailable') {
          updateStorageStatus('unavailable');
          updateEntries((previous) =>
            previous.map((item) =>
              item.key === key ? { ...item, saveState: 'not-persisted' } : item,
            ),
          );
        } else {
          failureVariant = outcome.variant;
          updateEntries((previous) =>
            previous.map((item) => (item.key === key ? { ...item, saveState: 'unsaved' } : item)),
          );
        }
      }

      if (sessionRef.current !== session) return;
      if (failureVariant) {
        const remaining = entriesRef.current.filter(
          (entry) => entry.saveState === 'unsaved',
        ).length;
        setQuota({ variant: failureVariant, unsavedCount: remaining });
      }
      if (savedInBatch > 0) {
        setLiveMessage(
          `${savedInBatch} ${savedInBatch === 1 ? 'report' : 'reports'} saved in this browser.`,
        );
      } else if (duplicateInBatch > 0) {
        setLiveMessage('This file has already been imported.');
      }
    } catch {
      if (sessionRef.current === session) {
        setGlobalError('Something went wrong while reading the files. Try choosing them again.');
      }
    } finally {
      if (sessionRef.current === session) {
        setBusy(false);
      }
    }
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    void handleFiles(files);
  };

  const openPicker = (): void => {
    if (!locked) inputRef.current?.click();
  };

  const onDragOver = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    if (!locked) setDragging(true);
  };

  const onDrop = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    setDragging(false);
    if (locked) return;
    void handleFiles(event.dataTransfer.files);
  };

  const deleteTarget = deleteTargetKey
    ? (entries.find((entry) => entry.key === deleteTargetKey) ?? null)
    : null;
  const sourceEntry = sourceRequest
    ? (entries.find((entry) => entry.key === sourceRequest.entryKey) ?? null)
    : null;

  const requestDeleteReport = (entryKey: string): void => {
    if (lockedRef.current) return;
    if (!entriesRef.current.some((entry) => entry.key === entryKey)) return;
    setDeleteError(null);
    setDeleteTargetKey(entryKey);
  };

  const cancelDeleteReport = (): void => {
    if (deletingRef.current) return;
    setDeleteTargetKey(null);
    setDeleteError(null);
  };

  const confirmDeleteReport = async (): Promise<void> => {
    const target = deleteTarget;
    if (!target || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    let removedSaved = false;
    try {
      if (target.saveState === 'saved') {
        await store.remove(target.id);
        removedSaved = true;
      }
      updateEntries((previous) => previous.filter((entry) => entry.key !== target.key));
      setDeleteTargetKey(null);
      setDeleting(false);
      deletingRef.current = false;
      const remainingSaved = entriesRef.current.filter(
        (entry) => entry.saveState === 'saved',
      ).length;
      if (removedSaved) {
        setLiveMessage(
          remainingSaved > 0
            ? `Report ${target.result.fileName} deleted. ${remainingSaved} saved ${remainingSaved === 1 ? 'report remains' : 'reports remain'}.`
            : `Report ${target.result.fileName} deleted. No saved reports remain.`,
        );
      } else {
        setLiveMessage(`${target.result.fileName} removed from this session list.`);
      }
      pendingFocusRef.current = focusTargetAfterDelete(entriesRef.current);
      if (entriesRef.current.some((entry) => entry.saveState === 'unsaved')) {
        void retryUnsaved();
      }
    } catch {
      deletingRef.current = false;
      setDeleting(false);
      setDeleteError('Report was not deleted. Data is unchanged. Try again.');
    }
  };

  const requestDeleteAll = (): void => {
    if (lockedRef.current) return;
    setDeleteError(null);
    setDeleteAllOpen(true);
  };

  const cancelDeleteAll = (): void => {
    if (deletingRef.current) return;
    setDeleteAllOpen(false);
    setDeleteError(null);
  };

  const confirmDeleteAll = async (): Promise<void> => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    try {
      await store.remove('all');
      sessionRef.current += 1;
      entriesRef.current = [];
      setEntries([]);
      setBusy(false);
      setRetrying(false);
      retryingRef.current = false;
      setDragging(false);
      if (inputRef.current) inputRef.current.value = '';
      setLastSavedAt(undefined);
      rulesRef.current = emptyRules();
      setRules(emptyRules());
      setBusyDecision(null);
      setDecisionErrors({});
      setToast(null);
      setForgetTargetId(null);
      setForgetError(null);
      setRuleDeleteTargetId(null);
      setRuleDeleteError(null);
      setFilters(DEFAULT_FILTERS);
      setTxKindFilter('semua');
      setSelectedFlowLinkId(null);
      setReviewFocusRequest(null);
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', ROUTE_HREFS.laporan);
      }
      setView('laporan');
      setDeleteAllOpen(false);
      setQuota(null);
      setSourceRequest(null);
      deletingRef.current = false;
      setDeleting(false);
      pendingFocusRef.current = 'storage-title';
      setLiveMessage('All Rekon data has been deleted from this browser.');
    } catch {
      deletingRef.current = false;
      setDeleting(false);
      setDeleteError('Data was not deleted and is still intact. Try again.');
    }
  };

  const persistedEntries = entries.filter((entry) => entry.saveState === 'saved');
  const persistedReportCount = persistedEntries.length;
  const persistedTransactionCount = persistedEntries.reduce(
    (total, entry) => total + countTransactions(entry.result),
    0,
  );
  const unsavedCount = entries.filter((entry) => entry.saveState === 'unsaved').length;
  const rulesPresent = hasAnyRule(rules);
  const hasData = entries.length > 0;
  const ledgerEntries = entries.filter((entry) => !isEstimateResult(entry.result));
  const estimateEntries = entries.filter((entry) => isEstimateResult(entry.result));
  const pendingReviewCount =
    eventsAnalysis.candidates.length +
    matchingAnalysis.candidates.length +
    ownershipAnalysis.candidates.length;
  const filterOptions = buildFilterOptions(canonicalEvents, rules, ownershipAnalysis);
  const effectiveFilters = normalizeFilters(filters, filterOptions);
  const monthlySummary = analyzeMonthly({
    events: canonicalEvents,
    rules,
    ownership: ownershipAnalysis,
    reports: entries,
    month: effectiveFilters.month ?? '',
    currency: effectiveFilters.currency,
    project: effectiveFilters.project,
    duplicates: eventsAnalysis.candidates,
    matches: matchingAnalysis.candidates,
    pendingReviewTotal: pendingReviewCount,
  });
  const flowMap = analyzeFlow({
    events: canonicalEvents,
    rules,
    ownership: ownershipAnalysis,
    reports: entries,
    month: effectiveFilters.month ?? '',
    currency: effectiveFilters.currency,
    project: effectiveFilters.project,
  });
  useEffect(() => {
    if (selectedFlowLinkId && !flowMap.links.some((link) => link.id === selectedFlowLinkId)) {
      setSelectedFlowLinkId(null);
    }
  }, [flowMap.links, selectedFlowLinkId]);
  const goToTransaksiWithKind = (kind: HomeTransactionKind): void => {
    keepTxKindRef.current = true;
    setTxKindFilter(kind);
  };
  const goToTxMode = (next: TxMode): void => {
    setTxMode(next);
    setReviewFocusRequest(null);
    pendingReviewFocusRef.current = false;
    if (typeof window !== 'undefined') {
      window.history.replaceState(
        null,
        '',
        next === 'decisions' ? TX_DECISION_HREF : TX_TABLE_HREF,
      );
    }
  };
  const goToReviewTransfers = (): void => {
    setSelectedFlowLinkId(null);
    setReviewFocusRequest('transfer');
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', ROUTE_HREFS.tinjauan);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };
  const reviewBusyAction =
    busyDecision &&
    (busyDecision.action === 'merge' ||
      busyDecision.action === 'separate' ||
      busyDecision.action === 'confirm' ||
      busyDecision.action === 'once' ||
      busyDecision.action === 'remember' ||
      busyDecision.action === 'not-internal')
      ? busyDecision.action
      : undefined;
  const deleteImpact = deleteTarget ? dedupeDeletionImpact(eventsAnalysis, deleteTarget.key) : null;
  const deleteImpactLines = [
    ...(deleteImpact && deleteImpact.keptEvents > 0
      ? [
          `${deleteImpact.keptEvents} ${deleteImpact.keptEvents === 1 ? 'event stays' : 'events stay'} saved because other evidence remains.`,
        ]
      : []),
    ...(deleteTarget
      ? (() => {
          const affectedPairs = matchingAnalysis.matchedPairs.filter(
            (pair) =>
              pair.gopay.evidence.some((evidence) => evidence.reportKey === deleteTarget.key) ||
              pair.gojek.evidence.some((evidence) => evidence.reportKey === deleteTarget.key),
          ).length;
          return affectedPairs > 0
            ? [
                `${affectedPairs} GoPay-Gojek ${affectedPairs === 1 ? 'pair is' : 'pairs are'} recalculated after this report is deleted.`,
              ]
            : [];
        })()
      : []),
  ];

  return (
    <div className="rk rk--sinyal sy-route">
      {view === 'ringkasan' ? (
        <HomeView
          hasReports={hasData}
          summary={monthlySummary}
          filters={effectiveFilters}
          filterOptions={filterOptions}
          locked={locked || busyDecision !== null}
          storageStatus={storageStatus}
          internalTransferMinor={flowMap.metrics.internalTransferMinor}
          onFiltersChange={setFilters}
          onClearProjectFilter={() => setFilters((previous) => ({ ...previous, project: 'semua' }))}
          onTransactionLink={goToTransaksiWithKind}
        />
      ) : view === 'peta' ? (
        <SinyalShell
          view="peta"
          title="Cashflow"
          headingId="peta-heading"
          pendingReview={pendingReviewCount}
        >
          <PetaView
            map={flowMap}
            filters={effectiveFilters}
            filterOptions={filterOptions}
            hasReports={hasData}
            onlyEstimates={hasData && canonicalEvents.length === 0}
            selectedLinkId={selectedFlowLinkId}
            locked={locked || busyDecision !== null}
            onFiltersChange={setFilters}
            onClearProjectFilter={() =>
              setFilters((previous) => ({ ...previous, project: 'semua' }))
            }
            onSelectLink={setSelectedFlowLinkId}
            onOpenPage={(entryKey, page) => {
              if (lockedRef.current) return;
              setSourceRequest({ entryKey, page });
            }}
            onOpenReview={goToReviewTransfers}
          />
        </SinyalShell>
      ) : view === 'tinjauan' ? (
        <SinyalShell
          view="tinjauan"
          title="Reviews"
          headingId="tinjauan-heading"
          pendingReview={pendingReviewCount}
        >
          <TinjauanView
            hasReports={hasData}
            {...(reviewFocusRequest === 'transfer' ? { initialFocusSection: 'transfer' } : {})}
            eventsAnalysis={eventsAnalysis}
            matchingAnalysis={matchingAnalysis}
            ownershipAnalysis={ownershipAnalysis}
            storageStatus={storageStatus}
            locked={locked || busyDecision !== null}
            busyKey={busyDecision?.key ?? null}
            {...(reviewBusyAction ? { busyAction: reviewBusyAction } : {})}
            errors={decisionErrors}
            onDedupeDecision={(key, decision) => void decideDedupe(key, decision)}
            onUndoDedupe={(key) => void undoDedupe(key)}
            onMatchDecision={(key, decision) => void decideMatch(key, decision)}
            onUndoMatch={(key) => void undoMatch(key)}
            onTransferDecision={decideTransfer}
            onUndoTransfer={undoTransfer}
            onRememberTransfer={rememberTransfer}
            onOpenPage={(entryKey, page) => {
              if (lockedRef.current) return;
              setSourceRequest({ entryKey, page });
            }}
          />
        </SinyalShell>
      ) : view === 'transaksi' ? (
        <SinyalShell
          view="transaksi"
          title="Transactions"
          headingId="transaksi-heading"
          pendingReview={pendingReviewCount}
        >
          <TransaksiView
            events={canonicalEvents}
            rules={rules}
            ownershipAnalysis={ownershipAnalysis}
            filters={effectiveFilters}
            filterOptions={filterOptions}
            mode={txMode}
            onModeChange={goToTxMode}
            pendingReviewCount={pendingReviewCount}
            decision={{
              hasReports: hasData,
              eventsAnalysis,
              matchingAnalysis,
              ownershipAnalysis,
              storageStatus,
              busyKey: busyDecision?.key ?? null,
              ...(reviewBusyAction ? { busyAction: reviewBusyAction } : {}),
              errors: decisionErrors,
              onDedupeDecision: (key, decision) => void decideDedupe(key, decision),
              onUndoDedupe: (key) => void undoDedupe(key),
              onMatchDecision: (key, decision) => void decideMatch(key, decision),
              onUndoMatch: (key) => void undoMatch(key),
              onTransferDecision: decideTransfer,
              onUndoTransfer: undoTransfer,
              onRememberTransfer: rememberTransfer,
              onOpenPage: (entryKey, page) => {
                if (lockedRef.current) return;
                setSourceRequest({ entryKey, page });
              },
            }}
            locked={locked || busyDecision !== null}
            kindFilter={txKindFilter}
            onKindFilterChange={setTxKindFilter}
            onFiltersChange={setFilters}
            onClearProjectFilter={() =>
              setFilters((previous) => ({ ...previous, project: 'semua' }))
            }
            onSaveCategoryCorrection={saveCategoryCorrectionFor}
            onRemoveCategoryCorrection={removeCategoryCorrectionFor}
            onSaveMerchantRule={saveMerchantRuleFor}
            onSaveProjectTag={saveProjectTagFor}
            onOpenPage={(entryKey, page) => {
              if (lockedRef.current) return;
              setSourceRequest({ entryKey, page });
            }}
          />
        </SinyalShell>
      ) : (
        <SinyalShell
          view="laporan"
          title="Reports"
          headingId="laporan-heading"
          pendingReview={pendingReviewCount}
        >
          <section className="sy-report-grid" aria-label="Local statement reader">
            <div className="sy-panel sy-report-intro">
              <span className="sy-eyebrow">LOCAL STATEMENT READER</span>
              <h2>Read statements straight from PDF.</h2>
              <p>
                Choose bank statements, digital wallet reports, or Gojek order history. Rekon shows
                dates, descriptions, transaction types, debits or credits, exact amounts, balances,
                and the source page.
              </p>
              <ul className="sy-report-points">
                <li>
                  <CheckIcon /> Read in this browser
                </li>
                <li>
                  <CheckIcon /> No upload
                </li>
                <li>
                  <CheckIcon /> Saved in this browser
                </li>
              </ul>
            </div>

            <div className="picker sy-report-picker">
              <input
                ref={inputRef}
                id="pdf-input"
                className="sr-only"
                type="file"
                accept=".pdf,application/pdf"
                multiple
                onChange={onInputChange}
                aria-label="Choose PDF statement files"
                tabIndex={-1}
              />
              <button
                ref={dropzoneRef}
                type="button"
                className={`dropzone sy-dropzone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
                onClick={openPicker}
                onDragOver={onDragOver}
                onDragEnter={onDragOver}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                disabled={locked}
                aria-describedby="dropzone-hint"
              >
                <span className="dropzone-icon sy-dropzone__icon">
                  {busy ? <span className="spinner" aria-hidden="true" /> : <UploadIcon />}
                </span>
                <span className="dropzone-title sy-dropzone__title">
                  {busy
                    ? 'Reading files in this browser...'
                    : dragging
                      ? 'Drop PDFs here'
                      : 'Choose or drop PDFs here'}
                </span>
                <span className="dropzone-sub sy-dropzone__sub">
                  {busy
                    ? 'Hang tight, text and balances are being checked.'
                    : 'BCA, SeaBank, Jenius, and GoPay statements, or Gojek order history. You can add several files at once.'}
                </span>
                {!busy && (
                  <span className="sy-btn sy-btn--primary sy-dropzone__cta">
                    <UploadIcon />
                    Choose files
                  </span>
                )}
              </button>
              <p id="dropzone-hint" className="picker-hint sy-picker-hint">
                <LockIcon size={14} />
                PDFs never leave this device. Imported results are saved automatically in this
                browser and can be deleted at any time.
              </p>
            </div>
          </section>

          {hasData && (
            <section className="next-step-strip sy-panel sy-next-step" aria-label="Next step">
              <p>
                <strong>
                  {persistedReportCount} {persistedReportCount === 1 ? 'report' : 'reports'} saved
                </strong>{' '}
                · {pendingReviewCount} need review
              </p>
              <div className="next-step-actions">
                <a className="sy-btn sy-btn--small" href="./">
                  View overview
                </a>
                {pendingReviewCount > 0 ? (
                  <a className="sy-btn sy-btn--small" href="reviews">
                    Reviews ({pendingReviewCount})
                  </a>
                ) : (
                  <button
                    type="button"
                    className="sy-btn sy-btn--small"
                    disabled
                    title="Nothing needs review."
                  >
                    Reviews (0)
                  </button>
                )}
              </div>
            </section>
          )}

          <section className="results sy-results" aria-label="Read results">
            {storageStatus === 'unavailable' && (
              <div className="notice notice-warning sy-notice" role="status">
                <span className="notice-icon">
                  <WarningIcon />
                </span>
                <div>
                  <strong>Browser storage is unavailable</strong>
                  <p>
                    Rekon can still read PDFs, but imported results last only until this page closes
                    and will not be saved in this browser.
                  </p>
                </div>
              </div>
            )}

            {globalError && (
              <div className="notice notice-danger sy-notice sy-notice--danger" role="alert">
                <span className="notice-icon">
                  <WarningIcon />
                </span>
                <div>
                  <strong>Some files could not be read.</strong>
                  <p>{globalError}</p>
                </div>
              </div>
            )}

            {busy && entries.length === 0 && (
              <div className="reading-card sy-state sy-panel" role="status" aria-live="polite">
                <span className="spinner" aria-hidden="true" />
                <div>
                  <strong>Reading files...</strong>
                  <span>Files stay on this device.</span>
                </div>
              </div>
            )}

            {ledgerEntries.length > 0 && (
              <BatchResults
                entries={ledgerEntries}
                busy={busy}
                locked={locked}
                onRequestDelete={requestDeleteReport}
                onOpenPage={(entryKey, page) => {
                  if (lockedRef.current) return;
                  setSourceRequest({ entryKey, page });
                }}
              />
            )}

            {estimateEntries.length > 0 && (
              <EstimatesSection
                entries={estimateEntries}
                locked={locked}
                onRequestDelete={requestDeleteReport}
                matchingAnalysis={matchingAnalysis}
              />
            )}

            {hasData && !busy && (
              <p className="analysis-note sy-analysis-note" role="status">
                After Deduplication and Matching: {canonicalEvents.length} unique events ·{' '}
                {pendingReviewCount} need review · {matchingAnalysis.estimates.length} orders are
                still estimates · {ownershipAnalysis.untracked.length} untracked funds.
              </p>
            )}

            {busy && ledgerEntries.length === 0 && estimateEntries.length > 0 && (
              <div className="reading-inline sy-reading-inline" role="status" aria-live="polite">
                <span className="spinner" aria-hidden="true" />
                Reading the next file...
              </div>
            )}

            {!busy && !hasData && !globalError && storageStatus !== 'loading' && (
              <section className="info-card sy-panel sy-info-card" aria-label="What Rekon shows">
                <p className="eyebrow sy-eyebrow">WHAT REKON SHOWS</p>
                <div className="info-grid">
                  <div>
                    <h2>Transactions read</h2>
                    <p>
                      Dates, descriptions, transaction types (transfer, payment, interest, tax),
                      debits or credits, exact amounts, and balances when available.
                    </p>
                  </div>
                  <div>
                    <h2>Source for every row</h2>
                    <p>
                      File name and source page, including descriptions that continue across pages.
                    </p>
                  </div>
                  <div>
                    <h2>Balance check</h2>
                    <p>
                      Opening balance plus transactions is compared with the closing balance.
                      Differences are flagged, never guessed.
                    </p>
                  </div>
                </div>
                <p className="info-note">
                  Rekon currently recognizes BCA, SeaBank, Jenius, GoPay, and text-based Gojek order
                  history. Scanned, locked, damaged, or other PDFs get an explanation without
                  guessed numbers.
                </p>
              </section>
            )}
          </section>

          {hasData && (
            <StoredRulesPanel
              rules={rules}
              ownershipAnalysis={ownershipAnalysis}
              canonicalEvents={canonicalEvents}
              locked={locked || busyDecision !== null}
              onForgetAccount={requestForgetAccount}
              onRemoveMerchantRule={requestRuleDelete}
            />
          )}

          <StoragePanel
            status={storageStatus}
            persistedReports={persistedReportCount}
            persistedTransactions={persistedTransactionCount}
            unsavedReports={unsavedCount}
            lastSavedAt={lastSavedAt}
            hasRules={rulesPresent}
            busy={locked}
            onRequestClearAll={requestDeleteAll}
          />
        </SinyalShell>
      )}

      <div id="results-live" className="sr-only" role="status" aria-live="polite">
        {liveMessage}
      </div>

      <Toast toast={toast} onDismiss={() => setToast(null)} />

      <DeleteReportDialog
        open={deleteTarget !== null}
        busy={deleting}
        fileName={deleteTarget?.result.fileName ?? ''}
        meta={deleteTarget ? dialogSubjectMeta(deleteTarget.result) : ''}
        {...(deleteImpactLines.length > 0 ? { impact: deleteImpactLines } : {})}
        error={deleteError}
        onCancel={cancelDeleteReport}
        onConfirm={() => void confirmDeleteReport()}
      />
      <DeleteAllDialog
        open={deleteAllOpen}
        busy={deleting}
        reportCount={persistedReportCount}
        transactionCount={persistedTransactionCount}
        unsavedCount={unsavedCount}
        hasRules={rulesPresent}
        error={deleteError}
        onCancel={cancelDeleteAll}
        onConfirm={() => void confirmDeleteAll()}
      />
      <ForgetAccountDialog
        open={forgetTarget !== null}
        accountLabel={forgetTarget?.label ?? ''}
        affectedCount={forgetTarget?.affectedEventIds.length ?? 0}
        busy={busyDecision?.action === 'undo' && busyDecision.key === (forgetTarget?.id ?? '')}
        error={forgetError}
        onCancel={cancelForgetAccount}
        onConfirm={() => void confirmForgetAccount()}
      />
      <RuleDeleteDialog
        open={ruleDeleteTarget !== null}
        subjectLabel={ruleDeleteSubject}
        affectedCount={ruleDeleteUsage}
        busy={busyDecision?.action === 'undo' && busyDecision.key === (ruleDeleteTarget?.id ?? '')}
        error={ruleDeleteError}
        onCancel={cancelRuleDelete}
        onConfirm={() => void confirmRuleDelete()}
      />
      <QuotaDialog
        open={quota !== null}
        variant={quota?.variant ?? 'quota'}
        unsavedCount={quota?.unsavedCount ?? 0}
        busy={retrying}
        onDismiss={() => setQuota(null)}
        onRetry={() => {
          setQuota(null);
          void retryUnsaved();
        }}
      />
      <PdfSourceDialogs
        request={sourceRequest}
        report={
          sourceEntry ? { fileName: sourceEntry.result.fileName, result: sourceEntry.result } : null
        }
        onCloseRequest={() => setSourceRequest(null)}
      />
    </div>
  );
}
