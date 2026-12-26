import { Drawer } from '@base-ui/react/drawer';
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, Sliders } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react';

import { bcaAccountLabel, statementDisplayName, variantLabel } from '../accountLabel';
import { evidenceId, type CanonicalEvent } from '../analysis/events';
import type { EstimateOrder, MatchingAnalysis } from '../analysis/matching';
import type { OwnershipAnalysis } from '../analysis/ownership';
import { StoragePanel, type StorageStatus } from '../Data';
import { useModalDialog } from '../dialog';
import {
  CheckIcon,
  CloseIcon,
  InfoIcon,
  LockIcon,
  TrashIcon,
  UploadIcon,
  WarningIcon,
} from '../icons';
import {
  formatMinor,
  formatMoney,
  formatSignedMoney,
  formatUnsignedMoney,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
  type Warning,
} from '../model';
import type { Rules } from '../store';
import {
  classifyResult,
  formatBillingPeriod,
  formatOrderTime,
  formatPeriod,
  isEstimateResult,
  type Verdict,
} from '../summary';
import { formatDisplayDate } from '../ui/format';
import { validate } from '../validate';
import { StoredRulesPanel } from './StoredRulesPanel';

export type SaveState = 'saving' | 'saved' | 'unsaved' | 'not-persisted';

/** Satu laporan sumber di layar: hasil impor sesi ini atau laporan tersimpan yang dimuat ulang. */
export interface ReportEntry {
  key: string;
  id: string;
  result: ImportResult;
  saveState: SaveState;
  duplicate?: boolean;
}

export interface SourcesViewProps {
  entries: ReportEntry[];
  rules: Rules;
  ownershipAnalysis: OwnershipAnalysis;
  canonicalEvents: CanonicalEvent[];
  matchingAnalysis?: MatchingAnalysis;
  storageStatus: StorageStatus;
  persistedReports: number;
  persistedTransactions: number;
  unsavedReports: number;
  lastSavedAt?: string;
  hasRules: boolean;
  busy: boolean;
  locked: boolean;
  dragging: boolean;
  globalError: string | null;
  onOpenPicker: () => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  dropzoneRef?: RefObject<HTMLButtonElement | null>;
  onRequestDelete: (entryKey: string) => void;
  onOpenPage?: (entryKey: string, page: number) => void;
  onForgetAccount?: (ruleId: string) => void;
  onRemoveMerchantRule?: (ruleId: string) => void;
  onRequestClearAll: () => void;
  focusEntryKey?: string | null;
  onFocusEntryHandled?: () => void;
  focusRequest?: 'estimates' | 'rules' | null;
  onFocusRequestHandled?: () => void;
}

type StatusTone = 'ok' | 'warning' | 'danger' | 'muted';

const VERDICT_META: Record<Verdict, { label: string; tone: StatusTone }> = {
  verified: { label: 'Verified', tone: 'ok' },
  mismatch: { label: 'Needs review', tone: 'warning' },
  unverified: { label: 'Needs review', tone: 'warning' },
  rejected: { label: 'Rejected', tone: 'danger' },
};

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

const GROUP_ORDER = [
  'rejected',
  'bca',
  'jenius-accounts',
  'jenius-cc',
  'seabank',
  'gopay',
  'gopay-jago',
  'gojek',
];

interface SourceIdentity {
  key: string;
  label: string;
  productTag: string;
  kind: 'ledger' | 'estimate' | 'rejected';
}

interface SourceGroup {
  key: string;
  label: string;
  productTag: string;
  kind: 'ledger' | 'estimate' | 'rejected';
  order: number;
  entries: ReportEntry[];
}

interface RawOrder {
  row: Row;
  separated: boolean;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function countTransactions(result: ImportResult): number {
  return result.statements.reduce((total, statement) => total + statement.rows.length, 0);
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

function sourceIdentity(entry: ReportEntry): SourceIdentity {
  const { result } = entry;
  const verdict = classifyResult(result);
  if (verdict === 'rejected' || result.statements.length === 0) {
    return {
      key: 'rejected',
      label: 'Could not be read',
      productTag: 'Needs attention',
      kind: 'rejected',
    };
  }
  if (isEstimateResult(result)) {
    return {
      key: 'gojek',
      label: 'Gojek · Order history',
      productTag: 'Outside verified totals',
      kind: 'estimate',
    };
  }
  const statements = result.statements;
  const first = statements[0]!;
  const provider = first.provider.trim();
  const lower = provider.toLowerCase();
  if (lower.includes('bca')) {
    const account = statements.map((statement) => bcaAccountLabel(statement)).find(Boolean);
    return {
      key: 'bca',
      label: 'BCA',
      productTag: account ? `Bank account · ${account}` : 'Bank account',
      kind: 'ledger',
    };
  }
  if (lower.includes('jenius')) {
    const card = statements.find((statement) => statement.billing !== undefined);
    if (card) {
      return {
        key: 'jenius-cc',
        label: 'Jenius · Credit card',
        productTag: card.cardLast4 ? `Credit card · •••• ${card.cardLast4}` : 'Credit card',
        kind: 'ledger',
      };
    }
    const currencies = [...new Set(statements.map((statement) => statement.currency))].join('/');
    return {
      key: 'jenius-accounts',
      label: 'Jenius · Accounts',
      productTag: `${plural(statements.length, 'account')} · ${currencies}`,
      kind: 'ledger',
    };
  }
  if (lower.includes('seabank')) {
    return {
      key: 'seabank',
      label: 'SeaBank',
      productTag: variantLabel(first.variant).includes('Koran')
        ? 'Current account'
        : 'Savings account',
      kind: 'ledger',
    };
  }
  if (lower.includes('gopay')) {
    const jago = statements.some((statement) => statement.variant === 'tabungan-jago');
    if (jago) {
      return {
        key: 'gopay-jago',
        label: 'GoPay · Tabungan by Jago',
        productTag: 'Savings wallet',
        kind: 'ledger',
      };
    }
    return { key: 'gopay', label: 'GoPay', productTag: 'Digital wallet', kind: 'ledger' };
  }
  if (lower.includes('gojek')) {
    return {
      key: 'gojek',
      label: 'Gojek · Order history',
      productTag: 'Outside verified totals',
      kind: 'estimate',
    };
  }
  return {
    key: `provider:${provider || 'unknown'}`,
    label: provider || 'Unknown provider',
    productTag: variantLabel(first.variant),
    kind: 'ledger',
  };
}

function entrySortKey(entry: ReportEntry): string {
  const months = entry.result.statements.flatMap((statement) => statement.period?.months ?? []);
  const ends = entry.result.statements
    .map((statement) => statement.period?.endDate?.slice(0, 7))
    .filter((value): value is string => Boolean(value));
  return [...months, ...ends].sort().at(-1) ?? '';
}

function compareEntriesNewest(a: ReportEntry, b: ReportEntry): number {
  const ak = entrySortKey(a);
  const bk = entrySortKey(b);
  if (ak !== bk) return bk.localeCompare(ak);
  return a.result.fileName.localeCompare(b.result.fileName) || a.key.localeCompare(b.key);
}

function buildGroups(entries: ReportEntry[]): SourceGroup[] {
  const map = new Map<string, SourceGroup>();
  for (const entry of entries) {
    const identity = sourceIdentity(entry);
    let group = map.get(identity.key);
    if (!group) {
      const index = GROUP_ORDER.indexOf(identity.key);
      group = {
        key: identity.key,
        label: identity.label,
        productTag: identity.productTag,
        kind: identity.kind,
        order: index >= 0 ? index : GROUP_ORDER.length,
        entries: [],
      };
      map.set(identity.key, group);
    }
    group.entries.push(entry);
  }
  const groups = [...map.values()].sort(
    (a, b) => a.order - b.order || a.label.localeCompare(b.label),
  );
  for (const group of groups) {
    group.entries.sort(compareEntriesNewest);
    const first = group.entries[0];
    if (first) group.productTag = sourceIdentity(first).productTag;
  }
  return groups;
}

function defaultGroup(groups: SourceGroup[]): SourceGroup | null {
  return groups.find((group) => group.key !== 'rejected') ?? groups[0] ?? null;
}

function defaultEntry(group: SourceGroup): ReportEntry | null {
  const issue = group.entries.find((entry) => {
    const verdict = classifyResult(entry.result);
    return verdict === 'mismatch' || (verdict === 'unverified' && !isEstimateResult(entry.result));
  });
  return issue ?? group.entries[0] ?? null;
}

function entryMetaLine(entry: ReportEntry): string {
  const { result } = entry;
  if (result.statements.length === 0) return 'No transactions read · Period not available';
  const periods = [
    ...new Set(
      result.statements
        .map((statement) =>
          statement.billing !== undefined
            ? formatBillingPeriod(statement.period)
            : formatPeriod(statement.period),
        )
        .filter((label) => label !== 'Not available'),
    ),
  ];
  const variants = [
    ...new Set(result.statements.map((statement) => variantLabel(statement.variant))),
  ];
  const parts = [
    periods.length > 0 ? periods.join(' / ') : 'Period not available',
    variants.join(' / '),
    ...(result.pageCount !== undefined ? [`${result.pageCount} pages`] : []),
  ];
  return parts.filter(Boolean).join(' · ');
}

function periodSummary(entry: ReportEntry): string {
  const { result } = entry;
  if (result.statements.length === 0) return 'Period not available';
  const periods = [
    ...new Set(
      result.statements
        .map((statement) =>
          statement.billing !== undefined
            ? formatBillingPeriod(statement.period)
            : formatPeriod(statement.period),
        )
        .filter((label) => label !== 'Not available'),
    ),
  ];
  return periods.length > 0 ? periods.join(' / ') : 'Period not available';
}

function balanceSummary(statements: Statement[]): { opening?: string; closing?: string } {
  if (statements.length === 0) return {};
  const closingStatements = statements.filter(
    (statement) => statement.closingBalance !== undefined,
  );
  if (closingStatements.length === 0) return {};
  const currencies = new Set(
    closingStatements.map((statement) => statement.closingBalance?.currency ?? ''),
  );
  if (currencies.size !== 1 || closingStatements.length !== statements.length) return {};
  const currency = [...currencies][0];
  if (!currency) return {};
  let closing = 0n;
  for (const statement of closingStatements) {
    closing += BigInt(statement.closingBalance?.minor ?? 0);
  }
  const hasOpening = statements.every(
    (statement) =>
      statement.openingBalance !== undefined && statement.openingBalance.currency === currency,
  );
  let opening: bigint | undefined;
  if (hasOpening) {
    opening = 0n;
    for (const statement of statements) {
      opening += BigInt(statement.openingBalance?.minor ?? 0);
    }
  }
  return {
    ...(opening !== undefined ? { opening: formatMinor(opening, currency) } : {}),
    closing: formatMinor(closing, currency),
  };
}

function collectWarnings(result: ImportResult): Warning[] {
  const seen = new Set<string>();
  const out: Warning[] = [];
  const add = (warning: Warning): void => {
    const hasAmounts = warning.expected !== undefined && warning.actual !== undefined;
    const key = hasAmounts
      ? [
          warning.code,
          warning.page ?? '',
          warning.expected?.minor ?? '',
          warning.actual?.minor ?? '',
          warning.difference?.minor ?? '',
        ].join('|')
      : [warning.code, warning.message, warning.page ?? ''].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    out.push(warning);
  };
  for (const warning of result.warnings) add(warning);
  for (const statement of result.statements) {
    for (const warning of statement.warnings) add(warning);
    for (const warning of validate(statement)) add(warning);
  }
  return out;
}

function resolvedOrders(
  entry: ReportEntry,
  matchingAnalysis: MatchingAnalysis | undefined,
): { all: number; visible: RawOrder[]; allMatched: boolean } {
  const indexed: { row: Row; statementIndex: number; rowIndex: number }[] = [];
  entry.result.statements.forEach((statement, statementIndex) => {
    if (statement.kind !== 'estimate') return;
    statement.rows.forEach((row, rowIndex) => {
      indexed.push({ row, statementIndex, rowIndex });
    });
  });
  if (!matchingAnalysis) {
    return {
      all: indexed.length,
      visible: indexed.map(({ row }) => ({ row, separated: false })),
      allMatched: false,
    };
  }
  const estimateByEvidence = new Map<string, EstimateOrder>();
  for (const item of matchingAnalysis.estimates) {
    const id = item.event.evidence[0]?.id;
    if (id) estimateByEvidence.set(id, item);
  }
  const visible: RawOrder[] = [];
  for (const { row, statementIndex, rowIndex } of indexed) {
    const estimate = estimateByEvidence.get(evidenceId(entry.key, statementIndex, rowIndex));
    if (estimate) visible.push({ row, separated: estimate.separated });
  }
  return { all: indexed.length, visible, allMatched: visible.length === 0 && indexed.length > 0 };
}

function StatusBadge({ verdict, estimate = false }: { verdict: Verdict; estimate?: boolean }) {
  if (estimate) {
    return (
      <span className="status-badge status-est" aria-label="File status: Estimate">
        <span aria-hidden="true">≈</span> Estimate
      </span>
    );
  }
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

function FileStatusBadge({ entry }: { entry: ReportEntry }) {
  return isEstimateResult(entry.result) ? (
    <StatusBadge verdict="unverified" estimate />
  ) : (
    <StatusBadge verdict={classifyResult(entry.result)} />
  );
}

function groupDotClass(group: SourceGroup): string | null {
  const verdicts = group.entries.map((entry) => classifyResult(entry.result));
  if (group.kind === 'estimate') return 'dot--est';
  if (verdicts.includes('rejected')) return 'dot--danger';
  if (verdicts.includes('mismatch') || verdicts.includes('unverified')) return '';
  return null;
}

function groupVerdict(group: SourceGroup): { verdict: Verdict; estimate: boolean } {
  if (group.kind === 'estimate') return { verdict: 'unverified', estimate: true };
  const verdicts = group.entries.map((entry) => classifyResult(entry.result));
  if (verdicts.includes('rejected')) return { verdict: 'rejected', estimate: false };
  if (verdicts.includes('mismatch')) return { verdict: 'mismatch', estimate: false };
  if (verdicts.includes('unverified')) return { verdict: 'unverified', estimate: false };
  return { verdict: 'verified', estimate: false };
}

function useIsMobileSources(): boolean {
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 820px)');
    const sync = () => setMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return mobile;
}

function StatusDot({ tone }: { tone: string | null }) {
  if (!tone) return null;
  return <span className={`dot ${tone}`} aria-hidden="true" />;
}

function EntryTypeTag({ type }: { type?: MutationEntryType }) {
  const label = type ? ENTRY_TYPE_LABELS[type] : undefined;
  if (!type || !label) return null;
  return <span className={`entry-tag entry-tag-${type}`}>{label}</span>;
}

type CardKind = 'purchase' | 'repayment' | 'interest' | 'fee';
const CARD_KIND_LABELS: Record<CardKind, string> = {
  purchase: 'Purchase',
  repayment: 'Repayment',
  interest: 'Interest',
  fee: 'Fee',
};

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

function SourcePageButtons({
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
  if (row.pages.length === 0) {
    return <span className="source-page source-page-static">Page unknown</span>;
  }
  return (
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
  );
}

function LedgerRawTable({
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
  return (
    <div
      className="table-scroll"
      role="region"
      aria-label={`${statementDisplayName(statement)} ${statement.currency} raw rows`}
      tabIndex={0}
    >
      <table className="ledger-table">
        <caption className="sr-only">
          Raw rows from {fileName} ({statement.currency})
        </caption>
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
          {statement.rows.map((row, index) => (
            <tr key={`${row.date}-${index}`}>
              <td className="cell-date">
                <time dateTime={row.date}>{formatDisplayDate(row.date)}</time>
                {row.time && <span className="time-sub">{row.time}</span>}
              </td>
              <td className="cell-desc" title={row.description || 'No description'}>
                <div className="raw-desc-line">
                  <EntryTypeTag type={row.entryType} />
                  <span className="raw-desc-text">{row.description || 'No description'}</span>
                  {(row.paymentMethod || row.externalId) && (
                    <span className="desc-meta">
                      {row.paymentMethod && <span className="method-tag">{row.paymentMethod}</span>}
                      {row.externalId && <span className="id-sub">ID {row.externalId}</span>}
                    </span>
                  )}
                </div>
              </td>
              <td className="num cell-debit">
                {row.kind === 'debit' ? (
                  formatUnsignedMoney(row.amount)
                ) : (
                  <span className="dash" aria-label="none">
                    —
                  </span>
                )}
              </td>
              <td className="num cell-credit">
                {row.kind === 'credit' ? (
                  formatUnsignedMoney(row.amount)
                ) : (
                  <span className="dash" aria-label="none">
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
              <td className="cell-source">
                <span className="source-file" title={fileName}>
                  {fileName}
                </span>
                <span className="source-pages">
                  <SourcePageButtons
                    row={row}
                    fileName={fileName}
                    entryKey={entryKey}
                    locked={locked}
                    onOpenPage={onOpenPage}
                  />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CardRawTable({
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
  return (
    <div
      className="table-scroll"
      role="region"
      aria-label={`${statementDisplayName(statement)} ${statement.currency} raw rows`}
      tabIndex={0}
    >
      <table className="ledger-table ledger-table--card">
        <caption className="sr-only">
          Raw card rows from {fileName} ({statement.currency})
        </caption>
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
          {statement.rows.map((row, index) => {
            const kind = cardKindOf(row);
            const showPosted = row.postedDate !== undefined && row.postedDate !== row.date;
            return (
              <tr key={`${row.date}-${index}`}>
                <td className="cell-kind">
                  <span className={`kind-chip kind-${kind}`}>{CARD_KIND_LABELS[kind]}</span>
                </td>
                <td className="cell-date">
                  <time dateTime={row.date}>{formatDisplayDate(row.date)}</time>
                  {showPosted && row.postedDate && (
                    <span className="date-sub">Posted {formatDisplayDate(row.postedDate)}</span>
                  )}
                </td>
                <td className="cell-desc" title={row.description || 'No description'}>
                  <span className="raw-desc-text">{row.description || 'No description'}</span>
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
                <td className="cell-source">
                  <span className="source-file" title={fileName}>
                    {fileName}
                  </span>
                  <span className="source-pages">
                    <SourcePageButtons
                      row={row}
                      fileName={fileName}
                      entryKey={entryKey}
                      locked={locked}
                      onOpenPage={onOpenPage}
                    />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EstimateOrdersTable({ orders, fileName }: { orders: RawOrder[]; fileName: string }) {
  return (
    <div
      className="table-scroll"
      role="region"
      aria-label={`Gojek order estimate table from ${fileName}`}
      tabIndex={0}
    >
      <table className="estimate-table">
        <caption className="sr-only">
          Gojek order estimates from {fileName}, not included in verified totals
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
  );
}

function WarningBlock({ warnings }: { warnings: Warning[] }) {
  if (warnings.length === 0) return null;
  const discrepancies = warnings.filter((warning) => warning.expected && warning.actual);
  const notes = warnings.filter((warning) => !(warning.expected && warning.actual));
  return (
    <>
      {discrepancies.map((warning, index) => (
        <div className="src-discrepancy" key={`${warning.code}-${index}`}>
          <strong>
            {warning.code === 'balance-mismatch'
              ? 'Balance mismatch'
              : warning.code === 'total-mismatch'
                ? 'Total mismatch'
                : 'Count mismatch'}
          </strong>
          <span className="src-discrepancy__grid">
            {warning.expected && (
              <span>
                <b>Expected</b> {formatMoney(warning.expected)}
              </span>
            )}
            {warning.actual && (
              <span>
                <b>Recorded</b> {formatMoney(warning.actual)}
              </span>
            )}
            {warning.difference && (
              <span>
                <b>Difference</b> {formatSignedMoney(warning.difference)}
              </span>
            )}
          </span>
        </div>
      ))}
      {notes.length > 0 && (
        <div className="src-notes" aria-label="Review notes">
          <strong>Review notes</strong>
          <ul>
            {notes.map((warning, index) => (
              <li key={`${warning.code}-${index}`}>
                <span>{warning.message}</span>
                {warning.page !== undefined && (
                  <span className="page-chip">Page {warning.page}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

interface SourceAuditProps {
  entry: ReportEntry;
  locked: boolean;
  matchingAnalysis?: MatchingAnalysis;
  onInspectRaw: () => void;
  onRequestDelete: (entryKey: string) => void;
}

function SourceInspector({
  entry,
  locked,
  matchingAnalysis,
  onInspectRaw,
  onRequestDelete,
}: SourceAuditProps) {
  const { result } = entry;
  const estimate = isEstimateResult(result);
  const verdict = classifyResult(result);
  const rejected = verdict === 'rejected' || result.statements.length === 0;
  const statements = result.statements;
  const balances = rejected || estimate ? {} : balanceSummary(statements);
  const rows = resolvedOrders(entry, estimate ? matchingAnalysis : undefined);
  const totalRows = countTransactions(result);
  const warnings = collectWarnings(result);
  const duplicateNote = entry.duplicate ? 'This file has already been imported.' : null;
  const showRawToggle = !rejected && (estimate ? rows.visible.length > 0 : totalRows > 0);
  return (
    <aside className="sy-panel ct-sidecar" aria-label="Statement audit">
      <header className="ct-sidecar__head">
        <div className="ct-sidecar__top">
          <span className="sy-eyebrow">Statement audit</span>
          <FileStatusBadge entry={entry} />
        </div>
        <h3>{result.fileName}</h3>
      </header>
      <div className="ct-sidecar__body">
        {duplicateNote && (
          <p className="src-inline-note">
            <InfoIcon size={13} /> {duplicateNote}
          </p>
        )}
        {estimate ? (
          <p className="src-inline-note src-inline-note--est">
            <span aria-hidden="true">≈</span> Estimate · Not included in verified totals.
          </p>
        ) : null}
        <dl className="ct-facts">
          <div className="ct-fact ct-fact--wide">
            <dt>Period</dt>
            <dd>{periodSummary(entry)}</dd>
          </div>
          {!rejected && !estimate && statements.length === 1 && balances.opening && (
            <div className="ct-fact">
              <dt>Opening</dt>
              <dd>{balances.opening}</dd>
            </div>
          )}
          {!rejected && !estimate && statements.length === 1 && balances.closing && (
            <div className="ct-fact">
              <dt>Closing</dt>
              <dd>{balances.closing}</dd>
            </div>
          )}
          {!rejected && !estimate && statements.length > 1 && balances.closing && (
            <div className="ct-fact">
              <dt>Closing</dt>
              <dd>{balances.closing}</dd>
            </div>
          )}
          <div className="ct-fact">
            <dt>{estimate ? 'Orders' : 'Extracted rows'}</dt>
            <dd>{totalRows}</dd>
          </div>
          <div className="ct-fact">
            <dt>Saved state</dt>
            <dd className="ct-fact__text">
              {entry.saveState === 'not-persisted'
                ? 'Not saved to browser'
                : entry.saveState === 'saved'
                  ? 'Saved'
                  : entry.saveState === 'unsaved'
                    ? 'Not saved'
                    : 'Saving...'}
            </dd>
          </div>
        </dl>
        {!rejected && !estimate && statements.length > 1 && (
          <div className="src-stmt-list" aria-label="Statement balances">
            {statements.map((statement, index) => {
              const blockWarnings = [...statement.warnings, ...validate(statement)];
              const hasMismatch = blockWarnings.some(
                (warning) =>
                  warning.code === 'balance-mismatch' ||
                  warning.code === 'total-mismatch' ||
                  warning.code === 'count-mismatch',
              );
              const hasWarning = blockWarnings.length > 0;
              return (
                <div
                  className="src-stmt-row"
                  key={`${statement.provider}-${statement.variant}-${index}`}
                >
                  <div className="src-stmt-row__name">
                    <strong>{statementDisplayName(statement)}</strong>
                    <span className="chip">{statement.currency}</span>
                  </div>
                  <div className="src-stmt-row__bal">
                    <span>
                      {statement.openingBalance
                        ? formatMoney(statement.openingBalance)
                        : 'Not available'}
                    </span>
                    <span aria-hidden="true">→</span>
                    <span>
                      {statement.closingBalance
                        ? formatMoney(statement.closingBalance)
                        : 'Not available'}
                    </span>
                    <span
                      className={`status-badge ${hasMismatch ? 'status-warning' : hasWarning ? 'status-muted' : 'status-ok'}`}
                    >
                      {hasMismatch ? 'Needs review' : hasWarning ? 'Review' : 'Balanced'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {estimate && rows.allMatched && (
          <p className="src-inline-note src-inline-note--ok">
            <CheckIcon size={13} /> All {rows.all} orders in this file match a GoPay payment.
            Details are in Transactions.
          </p>
        )}
        {estimate && !rows.allMatched && rows.all > 0 && (
          <p className="src-inline-note">
            {rows.visible.length === rows.all
              ? `${plural(rows.all, 'order')} still estimates`
              : `${rows.visible.length} of ${rows.all} orders are still estimates`}
          </p>
        )}
        {rejected && (
          <div className="src-discrepancy src-discrepancy--danger">
            <strong>Rejected</strong>
            <span>{rejectionReason(result)}</span>
          </div>
        )}
        {rejected && result.warnings.length > 0 && (
          <div className="src-notes" aria-label="Review notes">
            <ul>
              {result.warnings.map((warning, index) => (
                <li key={`${warning.code}-${index}`}>{warning.message}</li>
              ))}
            </ul>
          </div>
        )}
        {!rejected && <WarningBlock warnings={warnings} />}
      </div>
      <div className="ct-sidecar__foot">
        <div>
          {showRawToggle ? (
            <button
              type="button"
              className="sy-btn sy-btn--small"
              aria-haspopup="dialog"
              onClick={onInspectRaw}
            >
              Inspect raw rows ({totalRows})
            </button>
          ) : (
            <span className="ct-no-rows">
              {rejected
                ? 'No raw rows available'
                : estimate && rows.allMatched
                  ? 'All orders matched'
                  : 'No raw rows available'}
            </span>
          )}
        </div>
        <button
          type="button"
          className="sy-btn sy-btn--small sy-btn--danger-quiet"
          onClick={() => onRequestDelete(entry.key)}
          disabled={locked}
          title={locked ? 'Wait for the current process to finish.' : undefined}
        >
          <TrashIcon size={14} />
          Delete report
        </button>
      </div>
    </aside>
  );
}

interface RawRowsDialogProps {
  open: boolean;
  entry: ReportEntry;
  locked: boolean;
  matchingAnalysis?: MatchingAnalysis;
  onClose: () => void;
  onOpenPage?: (entryKey: string, page: number) => void;
}

function RawRowsBlocks({
  entry,
  locked,
  matchingAnalysis,
  onOpenPage,
}: {
  entry: ReportEntry;
  locked: boolean;
  matchingAnalysis?: MatchingAnalysis;
  onOpenPage?: (entryKey: string, page: number) => void;
}) {
  const { result } = entry;
  const estimate = isEstimateResult(result);
  const rows = resolvedOrders(entry, estimate ? matchingAnalysis : undefined);
  const visibleStatements = result.statements.filter(
    (statement) =>
      statement.rows.length > 0 ||
      statement.openingBalance !== undefined ||
      statement.closingBalance !== undefined ||
      statement.warnings.length > 0,
  );

  if (estimate) {
    return rows.visible.length > 0 ? (
      <div className="ct-raw-block">
        <EstimateOrdersTable orders={rows.visible} fileName={result.fileName} />
      </div>
    ) : (
      <p className="src-no-raw">No estimate orders to inspect.</p>
    );
  }

  return (
    <>
      {visibleStatements.map((statement, index) => (
        <div
          className="ct-raw-block"
          key={`${statement.provider}-${statement.variant}-${statement.currency}-${index}`}
        >
          {visibleStatements.length > 1 && (
            <div className="ct-raw-title">
              <strong>{statementDisplayName(statement)}</strong>
              <span className="chip">{statement.currency}</span>
            </div>
          )}
          {statement.billing !== undefined ? (
            <CardRawTable
              statement={statement}
              fileName={result.fileName}
              entryKey={entry.key}
              locked={locked}
              onOpenPage={onOpenPage}
            />
          ) : (
            <LedgerRawTable
              statement={statement}
              fileName={result.fileName}
              entryKey={entry.key}
              locked={locked}
              onOpenPage={onOpenPage}
            />
          )}
        </div>
      ))}
    </>
  );
}

function RawRowsDialog({
  open,
  entry,
  locked,
  matchingAnalysis,
  onClose,
  onOpenPage,
}: RawRowsDialogProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const { dialogRef, onCancel, onClick } = useModalDialog({
    open,
    onRequestClose: onClose,
    initialFocusRef: closeRef,
  });
  const { result } = entry;

  return (
    <dialog
      ref={dialogRef}
      className="dialog raw-rows-dialog sy-dialog"
      aria-labelledby="raw-rows-title"
      onCancel={onCancel}
      onClick={onClick}
    >
      <header className="raw-rows-dialog__head">
        <div className="raw-rows-dialog__title">
          <h2 id="raw-rows-title">
            Raw rows
            <span className="raw-rows-dialog__file" title={result.fileName}>
              {result.fileName}
            </span>
          </h2>
        </div>
        <button
          type="button"
          ref={closeRef}
          className="sy-icon-btn raw-rows-dialog__close"
          aria-label="Close raw rows"
          onClick={onClose}
        >
          <CloseIcon size={16} />
        </button>
      </header>
      <div className="raw-rows-dialog__body">
        <RawRowsBlocks
          entry={entry}
          locked={locked}
          {...(matchingAnalysis ? { matchingAnalysis } : {})}
          {...(onOpenPage ? { onOpenPage } : {})}
        />
      </div>
    </dialog>
  );
}

function MobileAuditDrawer({
  open,
  entry,
  providerLabel,
  page,
  locked,
  matchingAnalysis,
  onPageChange,
  onOpenChange,
  onRequestDelete,
  onOpenPage,
}: {
  open: boolean;
  entry: ReportEntry | null;
  providerLabel: string;
  page: 'audit' | 'raw';
  locked: boolean;
  matchingAnalysis?: MatchingAnalysis;
  onPageChange: (next: 'audit' | 'raw') => void;
  onOpenChange: (next: boolean) => void;
  onRequestDelete: (entryKey: string) => void;
  onOpenPage?: (entryKey: string, page: number) => void;
}) {
  if (!entry) return null;
  const { result } = entry;
  const estimate = isEstimateResult(result);
  const verdict = classifyResult(result);
  const rejected = verdict === 'rejected' || result.statements.length === 0;
  const statements = result.statements;
  const balances = rejected || estimate ? {} : balanceSummary(statements);
  const rows = resolvedOrders(entry, estimate ? matchingAnalysis : undefined);
  const totalRows = countTransactions(result);
  const warnings = collectWarnings(result);
  const duplicateNote = entry.duplicate ? 'This file has already been imported.' : null;
  const showRawToggle = !rejected && (estimate ? rows.visible.length > 0 : totalRows > 0);

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} swipeDirection="down">
      <Drawer.Portal>
        <Drawer.Backdrop className="src-drawer-backdrop" />
        <Drawer.Viewport className="src-drawer-viewport">
          <Drawer.Popup className="src-drawer-popup rk--sinyal">
            <div className="src-drawer-grabber" aria-hidden="true" />
            <header className="src-drawer-head">
              <div className="src-drawer-head__meta">
                <div className="src-drawer-head__top">
                  {page === 'raw' ? (
                    <button
                      type="button"
                      className="src-drawer-back"
                      onClick={() => onPageChange('audit')}
                    >
                      <ArrowLeft size={14} aria-hidden="true" />
                      <span>Back to audit</span>
                    </button>
                  ) : (
                    <>
                      <span className="sy-eyebrow">{providerLabel}</span>
                      <FileStatusBadge entry={entry} />
                    </>
                  )}
                </div>
                <Drawer.Title className="src-drawer-title">
                  {page === 'raw' ? `Raw rows · ${periodSummary(entry)}` : result.fileName}
                </Drawer.Title>
              </div>
              <Drawer.Close
                className="sy-icon-btn src-drawer-close"
                aria-label="Close statement audit"
              >
                <CloseIcon size={16} />
              </Drawer.Close>
            </header>

            <Drawer.Content className="src-drawer-body">
              {page === 'audit' ? (
                <div key="audit" className="src-drawer-step">
                  {duplicateNote && (
                    <p className="src-inline-note">
                      <InfoIcon size={13} /> {duplicateNote}
                    </p>
                  )}
                  {estimate ? (
                    <p className="src-inline-note src-inline-note--est">
                      <span aria-hidden="true">≈</span> Estimate · Not included in verified totals.
                    </p>
                  ) : null}
                  <dl className="ct-facts src-drawer-facts">
                    <div className="ct-fact ct-fact--wide">
                      <dt>Period</dt>
                      <dd>{periodSummary(entry)}</dd>
                    </div>
                    {!rejected && !estimate && statements.length === 1 && balances.opening && (
                      <div className="ct-fact">
                        <dt>Opening</dt>
                        <dd>{balances.opening}</dd>
                      </div>
                    )}
                    {!rejected && !estimate && balances.closing && (
                      <div className="ct-fact">
                        <dt>Closing</dt>
                        <dd>{balances.closing}</dd>
                      </div>
                    )}
                    <div className="ct-fact">
                      <dt>{estimate ? 'Orders' : 'Extracted rows'}</dt>
                      <dd>{totalRows}</dd>
                    </div>
                    <div className="ct-fact">
                      <dt>Saved state</dt>
                      <dd className="ct-fact__text">
                        {entry.saveState === 'not-persisted'
                          ? 'Not saved to browser'
                          : entry.saveState === 'saved'
                            ? 'Saved'
                            : entry.saveState === 'unsaved'
                              ? 'Not saved'
                              : 'Saving...'}
                      </dd>
                    </div>
                  </dl>

                  {!rejected && !estimate && statements.length > 1 && (
                    <div className="src-stmt-list" aria-label="Statement balances">
                      {statements.map((statement, index) => {
                        const blockWarnings = [...statement.warnings, ...validate(statement)];
                        const hasMismatch = blockWarnings.some(
                          (warning) =>
                            warning.code === 'balance-mismatch' ||
                            warning.code === 'total-mismatch' ||
                            warning.code === 'count-mismatch',
                        );
                        const hasWarning = blockWarnings.length > 0;
                        return (
                          <div
                            className="src-stmt-row"
                            key={`${statement.provider}-${statement.variant}-${index}`}
                          >
                            <div className="src-stmt-row__name">
                              <strong>{statementDisplayName(statement)}</strong>
                              <span className="chip">{statement.currency}</span>
                            </div>
                            <div className="src-stmt-row__bal">
                              <span>
                                {statement.openingBalance
                                  ? formatMoney(statement.openingBalance)
                                  : 'Not available'}
                              </span>
                              <span aria-hidden="true">→</span>
                              <span>
                                {statement.closingBalance
                                  ? formatMoney(statement.closingBalance)
                                  : 'Not available'}
                              </span>
                              <span
                                className={`status-badge ${hasMismatch ? 'status-warning' : hasWarning ? 'status-muted' : 'status-ok'}`}
                              >
                                {hasMismatch ? 'Needs review' : hasWarning ? 'Review' : 'Balanced'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {estimate && rows.allMatched && (
                    <p className="src-inline-note src-inline-note--ok">
                      <CheckIcon size={13} /> All {rows.all} orders in this file match a GoPay
                      payment. Details are in Transactions.
                    </p>
                  )}
                  {estimate && !rows.allMatched && rows.all > 0 && (
                    <p className="src-inline-note">
                      {rows.visible.length === rows.all
                        ? `${plural(rows.all, 'order')} still estimates`
                        : `${rows.visible.length} of ${rows.all} orders are still estimates`}
                    </p>
                  )}
                  {rejected && (
                    <div className="src-discrepancy src-discrepancy--danger">
                      <strong>Rejected</strong>
                      <span>{rejectionReason(result)}</span>
                    </div>
                  )}
                  {rejected && result.warnings.length > 0 && (
                    <div className="src-notes" aria-label="Review notes">
                      <ul>
                        {result.warnings.map((warning, index) => (
                          <li key={`${warning.code}-${index}`}>{warning.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {!rejected && <WarningBlock warnings={warnings} />}

                  <div className="src-drawer-actions">
                    {showRawToggle ? (
                      <button
                        type="button"
                        className="sy-btn src-drawer-raw-btn"
                        onClick={() => onPageChange('raw')}
                      >
                        <FileText size={14} aria-hidden="true" />
                        <span>Inspect raw rows ({totalRows})</span>
                      </button>
                    ) : (
                      <span className="ct-no-rows">
                        {rejected
                          ? 'No raw rows available'
                          : estimate && rows.allMatched
                            ? 'All orders matched'
                            : 'No raw rows available'}
                      </span>
                    )}
                    <button
                      type="button"
                      className="sy-btn sy-btn--danger-quiet src-drawer-delete-btn"
                      aria-label="Delete report"
                      disabled={locked}
                      onClick={() => {
                        onOpenChange(false);
                        onRequestDelete(entry.key);
                      }}
                    >
                      <TrashIcon size={15} />
                      <span className="sr-only">Delete report</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  key="raw"
                  className="src-drawer-step raw-rows-dialog__body src-drawer-raw-body"
                >
                  <RawRowsBlocks
                    entry={entry}
                    locked={locked}
                    {...(matchingAnalysis ? { matchingAnalysis } : {})}
                    {...(onOpenPage ? { onOpenPage } : {})}
                  />
                </div>
              )}
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

export function SourcesView({
  entries,
  rules,
  ownershipAnalysis,
  canonicalEvents,
  matchingAnalysis,
  storageStatus,
  persistedReports,
  persistedTransactions,
  unsavedReports,
  lastSavedAt,
  hasRules,
  busy,
  locked,
  dragging,
  globalError,
  onOpenPicker,
  onDragOver,
  onDragLeave,
  onDrop,
  dropzoneRef,
  onRequestDelete,
  onOpenPage,
  onForgetAccount,
  onRemoveMerchantRule,
  onRequestClearAll,
  focusEntryKey,
  onFocusEntryHandled,
  focusRequest,
  onFocusRequestHandled,
}: SourcesViewProps) {
  const groups = useMemo(() => buildGroups(entries), [entries]);
  const isMobile = useIsMobileSources();
  const [view, setView] = useState<'files' | 'browser'>('files');
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [selectedEntryKey, setSelectedEntryKey] = useState<string | null>(null);
  const [rawDialogEntryKey, setRawDialogEntryKey] = useState<string | null>(null);
  const [mobileGroupKey, setMobileGroupKey] = useState<string | null>(null);
  const [mobileAuditOpen, setMobileAuditOpen] = useState(false);
  const [mobileSheetPage, setMobileSheetPage] = useState<'audit' | 'raw'>('audit');
  const [mobileRulesOpen, setMobileRulesOpen] = useState(false);
  const pendingFocusRef = useRef<string | null>(null);
  const hasEntries = entries.length > 0;
  const totalRulesCount =
    (ownershipAnalysis.rememberedAccounts.length ?? 0) + (rules.merchantRules?.length ?? 0);

  const activeGroup =
    groups.find((group) => group.key === selectedGroupKey) ?? defaultGroup(groups);
  const activeEntry = activeGroup
    ? (activeGroup.entries.find((entry) => entry.key === selectedEntryKey) ??
      defaultEntry(activeGroup))
    : null;
  const mobileGroup = mobileGroupKey
    ? (groups.find((group) => group.key === mobileGroupKey) ?? null)
    : null;
  const rawDialogEntry =
    rawDialogEntryKey !== null
      ? (entries.find((entry) => entry.key === rawDialogEntryKey) ?? null)
      : null;

  useEffect(() => {
    if (entries.length === 0) {
      setView('files');
      setSelectedGroupKey(null);
      setSelectedEntryKey(null);
      setMobileGroupKey(null);
      setMobileAuditOpen(false);
      setMobileRulesOpen(false);
      return;
    }
    if (!hasEntries) return;
    if (mobileGroupKey && !groups.some((group) => group.key === mobileGroupKey)) {
      setMobileGroupKey(null);
      setMobileAuditOpen(false);
    }
    const current = groups.find((group) => group.key === selectedGroupKey);
    if (!current) {
      const next = defaultGroup(groups);
      if (next) {
        setSelectedGroupKey(next.key);
        setSelectedEntryKey(defaultEntry(next)?.key ?? null);
      }
      return;
    }
    if (!current.entries.some((entry) => entry.key === selectedEntryKey)) {
      setSelectedEntryKey(defaultEntry(current)?.key ?? null);
      setMobileAuditOpen(false);
    }
  }, [entries.length, groups, selectedGroupKey, selectedEntryKey, mobileGroupKey, hasEntries]);

  useEffect(() => {
    if (!focusEntryKey) return;
    const group = groups.find((item) => item.entries.some((entry) => entry.key === focusEntryKey));
    if (!group) return;
    setView('files');
    setSelectedGroupKey(group.key);
    setSelectedEntryKey(focusEntryKey);
    setMobileGroupKey(group.key);
    setMobileSheetPage('audit');
    setMobileAuditOpen(true);
    onFocusEntryHandled?.();
  }, [focusEntryKey, groups, onFocusEntryHandled]);

  useEffect(() => {
    if (!focusRequest || storageStatus === 'loading') return;
    if (focusRequest === 'rules') {
      if (entries.length === 0) {
        pendingFocusRef.current = 'sources-onboarding-title';
      } else {
        setView('browser');
        setMobileRulesOpen(true);
        pendingFocusRef.current = 'stored-rules-title';
      }
      return;
    }
    if (entries.length === 0) {
      pendingFocusRef.current = 'sources-onboarding-title';
      return;
    }
    const estimates = groups.find((group) => group.key === 'gojek');
    if (estimates) {
      setView('files');
      setSelectedGroupKey('gojek');
      setSelectedEntryKey(defaultEntry(estimates)?.key ?? null);
      setMobileGroupKey('gojek');
      pendingFocusRef.current = 'estimates-heading';
    } else {
      setView('browser');
      setMobileRulesOpen(true);
      pendingFocusRef.current = 'storage-title';
    }
  }, [focusRequest, storageStatus, groups, entries.length]);

  useEffect(() => {
    const targetId = pendingFocusRef.current;
    if (!targetId) return;
    const target = document.getElementById(targetId);
    if (!target) return;
    pendingFocusRef.current = null;
    target.scrollIntoView({ block: 'center' });
    target.focus({ preventScroll: true });
    onFocusRequestHandled?.();
  }, [
    view,
    selectedGroupKey,
    selectedEntryKey,
    mobileGroupKey,
    mobileRulesOpen,
    entries,
    focusRequest,
    onFocusRequestHandled,
  ]);

  const selectGroup = (group: SourceGroup): void => {
    setView('files');
    setSelectedGroupKey(group.key);
    setSelectedEntryKey(defaultEntry(group)?.key ?? null);
  };

  const selectEntry = (group: SourceGroup, entry: ReportEntry): void => {
    setView('files');
    setSelectedGroupKey(group.key);
    setSelectedEntryKey(entry.key);
  };

  const showOnboarding = !hasEntries;

  const handlePanelDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && event.currentTarget.contains(nextTarget)) return;
    onDragLeave();
  };

  return (
    <div
      className={`sources-view sy-view${!showOnboarding && dragging ? ' is-dragging' : ''}`}
      onDragOver={!showOnboarding ? onDragOver : undefined}
      onDragEnter={!showOnboarding ? onDragOver : undefined}
      onDragLeave={!showOnboarding ? handlePanelDragLeave : undefined}
      onDrop={!showOnboarding ? onDrop : undefined}
    >
      {showOnboarding ? (
        <>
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
          <section className="sy-panel src-onboarding" aria-labelledby="sources-onboarding-title">
            <span className="sy-eyebrow">SOURCES</span>
            <h2 id="sources-onboarding-title" tabIndex={-1}>
              Add your first report
            </h2>
            <p className="src-onboarding__lead">
              Drop a bank statement, wallet report, or Gojek order history. Rekon reads it locally
              in this browser.
            </p>
            <button
              ref={dropzoneRef}
              type="button"
              className={`dropzone sy-dropzone src-onboarding__dropzone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
              onClick={onOpenPicker}
              onDragOver={onDragOver}
              onDragEnter={onDragOver}
              onDragLeave={onDragLeave}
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
                  : 'BCA, SeaBank, Jenius, GoPay, or Gojek · several files at once'}
              </span>
              {!busy && (
                <span className="sy-btn sy-btn--primary sy-dropzone__cta">Choose files</span>
              )}
            </button>
            <p id="dropzone-hint" className="picker-hint sy-picker-hint">
              <LockIcon size={14} />
              Read locally. Saved in this browser only.
            </p>
          </section>
        </>
      ) : (
        <>
          {dragging && (
            <div className="src-drop-overlay" aria-hidden="true">
              <div className="src-drop-overlay__card">
                <UploadIcon />
                <strong>Drop PDFs to import</strong>
                <span>BCA, SeaBank, Jenius, GoPay, or Gojek · processed locally</span>
              </div>
            </div>
          )}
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
          {busy && (
            <div className="reading-inline sy-reading-inline" role="status" aria-live="polite">
              <span className="spinner" aria-hidden="true" />
              Reading the next file...
            </div>
          )}
          {isMobile ? (
            <>
              {!mobileGroup ? (
                <div className="src-mobile-root">
                  <section className="src-m-section" aria-label="Source providers">
                    <div className="src-m-section__head">
                      <span className="src-m-section__title">Providers</span>
                      <span className="src-m-section__meta">{plural(entries.length, 'PDF')}</span>
                    </div>
                    <div className="sy-panel src-m-list">
                      {groups.map((group) => {
                        const badge = groupVerdict(group);
                        return (
                          <button
                            key={group.key}
                            type="button"
                            className="src-m-row"
                            onClick={() => {
                              setSelectedGroupKey(group.key);
                              setSelectedEntryKey(defaultEntry(group)?.key ?? null);
                              setMobileGroupKey(group.key);
                            }}
                          >
                            <span className="src-m-row__main">
                              <strong className="src-m-row__title">{group.label}</strong>
                              <span className="src-m-row__sub">
                                {group.productTag} · {plural(group.entries.length, 'file')}
                              </span>
                            </span>
                            <span className="src-m-row__trailing">
                              <StatusBadge verdict={badge.verdict} estimate={badge.estimate} />
                              <ChevronRight size={15} className="src-m-chev" aria-hidden="true" />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <button
                    type="button"
                    className="src-m-utility-row"
                    onClick={() => setMobileRulesOpen(true)}
                  >
                    <span className="src-m-utility-row__left">
                      <Sliders size={15} className="src-m-chev" aria-hidden="true" />
                      <span>Rules &amp; browser storage</span>
                    </span>
                    <span className="src-m-utility-row__right">
                      <span>{plural(totalRulesCount, 'rule')}</span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </span>
                  </button>
                </div>
              ) : (
                <div className="src-mobile-provider">
                  <div className="src-m-drill-bar">
                    <button
                      type="button"
                      className="src-m-back-btn"
                      onClick={() => setMobileGroupKey(null)}
                    >
                      <ChevronLeft size={16} aria-hidden="true" />
                      <span>Sources</span>
                    </button>
                    <button
                      type="button"
                      className="src-m-add-btn"
                      onClick={onOpenPicker}
                      disabled={locked}
                    >
                      <UploadIcon />
                      <span>Add PDF</span>
                    </button>
                  </div>

                  <header className="src-m-prov-head">
                    <h2
                      id={
                        mobileGroup.kind === 'estimate'
                          ? 'estimates-heading'
                          : 'sources-table-heading'
                      }
                      tabIndex={-1}
                    >
                      {mobileGroup.label}
                    </h2>
                    <p>{mobileGroup.productTag}</p>
                  </header>

                  {mobileGroup.kind !== 'rejected' && (
                    <div className="src-m-summary">
                      <div className="src-m-summary__stat">
                        <span className="src-m-summary__label">Latest balance</span>
                        <span className="src-m-summary__val">
                          {mobileGroup.kind === 'estimate'
                            ? 'Estimate'
                            : (balanceSummary(mobileGroup.entries[0]?.result.statements ?? [])
                                .closing ?? '—')}
                        </span>
                      </div>
                      <div className="src-m-summary__stat src-m-summary__stat--end">
                        <span className="src-m-summary__label">Statements</span>
                        <span className="src-m-summary__val">{mobileGroup.entries.length}</span>
                      </div>
                    </div>
                  )}

                  <section className="src-m-section" aria-label={`${mobileGroup.label} statements`}>
                    <div className="src-m-section__head">
                      <span className="src-m-section__title">Statements</span>
                      <span className="src-m-section__meta">Newest first</span>
                    </div>
                    <div className="sy-panel src-m-list">
                      {mobileGroup.entries.map((entry) => {
                        const estimate = isEstimateResult(entry.result);
                        const balances = balanceSummary(entry.result.statements);
                        return (
                          <button
                            key={entry.key}
                            type="button"
                            className="src-m-row"
                            onClick={() => {
                              setSelectedGroupKey(mobileGroup.key);
                              setSelectedEntryKey(entry.key);
                              setMobileSheetPage('audit');
                              setMobileAuditOpen(true);
                            }}
                          >
                            <span className="src-m-row__main">
                              <strong className="src-m-row__title">{periodSummary(entry)}</strong>
                              <span className="src-m-row__sub">
                                {entry.result.fileName} ·{' '}
                                {plural(countTransactions(entry.result), 'row')}
                              </span>
                              {entry.duplicate && (
                                <span className="ct-sub src-dup-note">
                                  This file has already been imported.
                                </span>
                              )}
                            </span>
                            <span className="src-m-row__right">
                              <span className="src-m-row__amount">
                                {estimate ? 'Estimate' : (balances.closing ?? '—')}
                              </span>
                              <FileStatusBadge entry={entry} />
                              {(entry.saveState === 'unsaved' || entry.saveState === 'saving') && (
                                <SaveStateChip state={entry.saveState} />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                </div>
              )}

              <MobileAuditDrawer
                open={mobileAuditOpen}
                entry={activeEntry}
                providerLabel={mobileGroup?.label ?? activeGroup?.label ?? 'Statement'}
                page={mobileSheetPage}
                locked={locked}
                {...(matchingAnalysis ? { matchingAnalysis } : {})}
                onPageChange={setMobileSheetPage}
                onOpenChange={(open) => {
                  setMobileAuditOpen(open);
                  if (!open) setMobileSheetPage('audit');
                }}
                onRequestDelete={onRequestDelete}
                {...(onOpenPage ? { onOpenPage } : {})}
              />

              <Drawer.Root
                open={mobileRulesOpen}
                onOpenChange={setMobileRulesOpen}
                swipeDirection="down"
              >
                <Drawer.Portal>
                  <Drawer.Backdrop className="src-drawer-backdrop" />
                  <Drawer.Viewport className="src-drawer-viewport">
                    <Drawer.Popup className="src-drawer-popup rk--sinyal">
                      <div className="src-drawer-grabber" aria-hidden="true" />
                      <header className="src-drawer-head">
                        <div className="src-drawer-head__meta">
                          <span className="sy-eyebrow">Browser data</span>
                          <Drawer.Title className="src-drawer-title">
                            Rules &amp; storage
                          </Drawer.Title>
                        </div>
                        <Drawer.Close
                          className="sy-icon-btn src-drawer-close"
                          aria-label="Close rules and storage"
                        >
                          <CloseIcon size={16} />
                        </Drawer.Close>
                      </header>
                      <Drawer.Content className="src-drawer-body src-drawer-rules-body">
                        <StoredRulesPanel
                          rules={rules}
                          ownershipAnalysis={ownershipAnalysis}
                          canonicalEvents={canonicalEvents}
                          locked={locked || busy}
                          {...(onForgetAccount ? { onForgetAccount } : {})}
                          {...(onRemoveMerchantRule ? { onRemoveMerchantRule } : {})}
                        />
                        <StoragePanel
                          status={storageStatus}
                          persistedReports={persistedReports}
                          persistedTransactions={persistedTransactions}
                          unsavedReports={unsavedReports}
                          {...(lastSavedAt !== undefined ? { lastSavedAt } : {})}
                          hasRules={hasRules}
                          busy={locked}
                          onRequestClearAll={() => {
                            setMobileRulesOpen(false);
                            onRequestClearAll();
                          }}
                        />
                      </Drawer.Content>
                    </Drawer.Popup>
                  </Drawer.Viewport>
                </Drawer.Portal>
              </Drawer.Root>
            </>
          ) : (
            <div className="tp-layout">
              <aside className="split-rail tp-rail src-rail">
                <nav className="sy-panel split-nav" aria-label="Source providers">
                  <div className="split-nav__sec">Providers</div>
                  {groups.map((group) => (
                    <button
                      key={group.key}
                      type="button"
                      className={`split-nav__btn split-nav__btn--compact src-nav-btn${
                        view === 'files' && activeGroup?.key === group.key ? ' is-active' : ''
                      }`}
                      aria-current={
                        view === 'files' && activeGroup?.key === group.key ? 'true' : undefined
                      }
                      onClick={() => selectGroup(group)}
                    >
                      <span className="split-nav__label">
                        <strong>{group.label}</strong>
                      </span>
                      <span className="split-nav__right">
                        <StatusDot tone={groupDotClass(group)} />
                        <span>{group.entries.length}</span>
                      </span>
                    </button>
                  ))}
                  <div className="split-nav__sec">Browser data</div>
                  <button
                    type="button"
                    className={`split-nav__btn split-nav__btn--compact src-nav-btn${
                      view === 'browser' ? ' is-active' : ''
                    }`}
                    aria-current={view === 'browser' ? 'true' : undefined}
                    onClick={() => setView('browser')}
                  >
                    <span className="split-nav__label">
                      <strong>Rules &amp; storage</strong>
                    </span>
                    <span className="split-nav__right">
                      <span>
                        {(ownershipAnalysis.rememberedAccounts.length ?? 0) +
                          (rules.merchantRules?.length ?? 0)}
                      </span>
                    </span>
                  </button>
                </nav>
              </aside>

              {view === 'browser' ? (
                <div className="tp-utility">
                  <StoredRulesPanel
                    rules={rules}
                    ownershipAnalysis={ownershipAnalysis}
                    canonicalEvents={canonicalEvents}
                    locked={locked || busy}
                    {...(onForgetAccount ? { onForgetAccount } : {})}
                    {...(onRemoveMerchantRule ? { onRemoveMerchantRule } : {})}
                  />
                  <StoragePanel
                    status={storageStatus}
                    persistedReports={persistedReports}
                    persistedTransactions={persistedTransactions}
                    unsavedReports={unsavedReports}
                    {...(lastSavedAt !== undefined ? { lastSavedAt } : {})}
                    hasRules={hasRules}
                    busy={locked}
                    onRequestClearAll={onRequestClearAll}
                  />
                </div>
              ) : activeGroup && activeEntry ? (
                <>
                  <section className="sy-panel ct-table-panel tp-table">
                    <header className="detail-head src-detail-head">
                      <div>
                        <h2
                          id={
                            activeGroup.kind === 'estimate'
                              ? 'estimates-heading'
                              : 'sources-table-heading'
                          }
                          tabIndex={-1}
                        >
                          {activeGroup.label}
                        </h2>
                        <p>
                          {activeGroup.productTag} ·{' '}
                          {plural(activeGroup.entries.length, 'statement')} · newest first
                        </p>
                      </div>
                    </header>
                    <div className="ct-table-scroll">
                      <table className="ct-table tp-table-grid">
                        <thead>
                          <tr>
                            <th>Statement</th>
                            <th className="num tp-col-closing">Closing</th>
                            <th className="num tp-col-rows">Rows</th>
                            <th className="tp-col-status">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeGroup.entries.map((entry) => {
                            const active = activeEntry.key === entry.key;
                            const estimate = isEstimateResult(entry.result);
                            const balances = balanceSummary(entry.result.statements);
                            return (
                              <tr
                                key={entry.key}
                                className={`ct-row${active ? ' is-selected' : ''}`}
                                onClick={() => selectEntry(activeGroup, entry)}
                              >
                                <td>
                                  <button
                                    type="button"
                                    className="src-rowbtn"
                                    aria-pressed={active}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      selectEntry(activeGroup, entry);
                                    }}
                                  >
                                    <strong className="ct-file">{entry.result.fileName}</strong>
                                    <span className="ct-sub">{entryMetaLine(entry)}</span>
                                    {entry.duplicate && (
                                      <span className="ct-sub src-dup-note">
                                        This file has already been imported.
                                      </span>
                                    )}
                                  </button>
                                </td>
                                <td className="num mono tp-col-closing">
                                  {estimate ? 'Estimate' : (balances.closing ?? '—')}
                                </td>
                                <td className="num mono tp-col-rows">
                                  {countTransactions(entry.result)}
                                </td>
                                <td>
                                  <div className="src-status-cell">
                                    <FileStatusBadge entry={entry} />
                                    {(entry.saveState === 'unsaved' ||
                                      entry.saveState === 'saving') && (
                                      <SaveStateChip state={entry.saveState} />
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                  <SourceInspector
                    entry={activeEntry}
                    locked={locked}
                    {...(matchingAnalysis ? { matchingAnalysis } : {})}
                    onInspectRaw={() => setRawDialogEntryKey(activeEntry.key)}
                    onRequestDelete={onRequestDelete}
                  />
                  <RawRowsDialog
                    open={rawDialogEntry !== null}
                    entry={rawDialogEntry ?? activeEntry}
                    locked={locked}
                    {...(matchingAnalysis ? { matchingAnalysis } : {})}
                    onClose={() => setRawDialogEntryKey(null)}
                    {...(onOpenPage ? { onOpenPage } : {})}
                  />
                </>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
