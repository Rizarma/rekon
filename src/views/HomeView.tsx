import type { ReactNode } from 'react';

import type { MonthlySummaryVM } from '../analysis/monthly';
import type { StorageStatus } from '../Data';
import type { FilterOptions, FilterState } from '../ui/filters';

export type HomeTransactionKind =
  | 'semua'
  | 'pengeluaran'
  | 'pemasukan'
  | 'transfer-internal'
  | 'pelunasan-pokok'
  | 'bunga-biaya'
  | 'dana-belum-terlacak';

export interface HomeViewProps {
  hasReports: boolean;
  summary: MonthlySummaryVM;
  filters: FilterState;
  filterOptions: FilterOptions;
  locked?: boolean;
  storageStatus?: StorageStatus;
  error?: string | null;
  internalTransferMinor?: bigint;
  onFiltersChange: (next: FilterState) => void;
  onClearProjectFilter: () => void;
  onRetry?: () => void;
  onTransactionLink?: (kind: HomeTransactionKind) => void;
}

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const CATEGORY_META: Record<string, { label: string; color: string }> = {
  'makan-minum': { label: 'Food & dining', color: 'var(--sy-cat-food)' },
  transportasi: { label: 'Transport', color: 'var(--sy-cat-transport)' },
  'belanja-harian': { label: 'Everyday shopping', color: 'var(--sy-cat-shopping)' },
  'rumah-tagihan': { label: 'Home & bills', color: 'var(--sy-cat-home)' },
  langganan: { label: 'Subscriptions', color: 'var(--sy-cat-subscriptions)' },
  kesehatan: { label: 'Health', color: 'var(--sy-cat-health)' },
  pendidikan: { label: 'Education', color: 'var(--sy-cat-education)' },
  hiburan: { label: 'Entertainment', color: 'var(--sy-cat-entertainment)' },
  'biaya-administrasi': { label: 'Admin fees', color: 'var(--sy-cat-fees)' },
  lainnya: { label: 'Other', color: 'var(--sy-cat-other)' },
};

const INTEREST_LABELS: Record<string, string> = {
  'interest-paid': 'Interest paid',
  fees: 'Fees',
  'interest-received': 'Interest received',
  tax: 'Tax on interest',
};

function monthLabel(month: string | null | undefined): string {
  if (!month) return 'No period';
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const name = MONTHS_EN[Number(match[2]) - 1];
  return name ? `${name} ${match[1]}` : month;
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatHomeMoney(minor: bigint, currency: string): string {
  const code = currency.trim().toUpperCase();
  const digits = code === 'JPY' || code === 'KRW' ? 0 : 2;
  const negative = minor < 0n;
  const raw = (negative ? -minor : minor).toString().padStart(digits + 1, '0');
  const integer = groupThousands(raw.slice(0, raw.length - digits));
  const fraction = digits > 0 ? `.${raw.slice(raw.length - digits)}` : '';
  const magnitude = code === 'IDR' ? `Rp${integer}${fraction}` : `${code} ${integer}${fraction}`;
  return negative ? `-${magnitude}` : magnitude;
}

function formatSignedHomeMoney(minor: bigint, currency: string): string {
  return minor > 0n ? `+${formatHomeMoney(minor, currency)}` : formatHomeMoney(minor, currency);
}

function savingsRate(summary: MonthlySummaryVM): number | null {
  const inflow = summary.cashFlow.combined.inflowMinor;
  if (inflow <= 0n) return null;
  return Math.round((Number(summary.cashFlow.combined.netMinor) / Number(inflow)) * 100);
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

type ProvisionalReason = MonthlySummaryVM['provisionalReasons'][number];

function reportFilesSummary(files: readonly string[]): string {
  if (files.length <= 3) return files.join(', ');
  return `${files.slice(0, 3).join(', ')} +${files.length - 3} more files`;
}

function reasonCount(reason: ProvisionalReason, fallback: number): number {
  const match = /\d+/.exec(reason.message);
  return match ? Number(match[0]) : fallback;
}

function provisionalCopy(reason: ProvisionalReason, summary: MonthlySummaryVM): string {
  switch (reason.kind) {
    case 'coverage-gap':
      return 'Some days in this period have no statement data yet. Figures only cover the period available in your reports.';
    case 'balance-mismatch':
      return "A statement's opening balance, inflows, and outflows don't match its closing balance. Amounts from that statement are held out of verified totals.";
    case 'billing-cutoff':
      return 'This card statement only covers transactions up to its statement date. Spending after that date may not be included yet.';
    case 'repayment-without-details':
      return "A card repayment is recorded in Cash out, but the card purchase details aren't available yet, so the purchase dates and amounts can't be checked.";
    case 'pending-duplicates': {
      const count = reasonCount(reason, summary.coverage.pendingDuplicateCount);
      return count === 1
        ? '1 possible duplicate still needs review. It is counted separately for now.'
        : `${count} possible duplicates still need review. Each is counted separately for now.`;
    }
    case 'pending-matches': {
      const count = reasonCount(reason, summary.coverage.pendingMatchCount);
      return count === 1
        ? '1 GoPay-Gojek match still needs review.'
        : `${count} GoPay-Gojek matches still need review.`;
    }
    case 'pending-transfers': {
      const count = reasonCount(reason, summary.coverage.pendingTransferCount);
      return count === 1
        ? '1 outgoing transfer is not marked yet and appears as Needs review in cash flow.'
        : `${count} outgoing transfers are not marked yet and appear as Needs review in cash flow.`;
    }
    default:
      return reason.message;
  }
}

function categoryMeta(categoryId: string, fallbackName: string): { label: string; color: string } {
  return CATEGORY_META[categoryId] ?? { label: fallbackName, color: 'var(--sy-cat-other)' };
}

function SvgIcon({
  children,
  size = 18,
  strokeWidth = 1.8,
}: {
  children: ReactNode;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function HomeIcon({ size = 19 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M4 10.5 12 4l8 6.5V20H4z" />
      <path d="M9.5 20v-6h5v6" />
    </SvgIcon>
  );
}

function FlowIcon({ size = 19 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="18" cy="18" r="2.2" />
      <path d="M8.2 6H14a4 4 0 0 1 0 8h-4a4 4 0 0 0 0 8h5.8" />
    </SvgIcon>
  );
}

function ReceiptIcon({ size = 19 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8.5h6M9 12.5h6" />
    </SvgIcon>
  );
}

function ChartIcon({ size = 19 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M4 20V10M9.3 20V4M14.7 20v-8M20 20V7" />
    </SvgIcon>
  );
}

function InboxIcon({ size = 16 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M4 5.5h16l-1.5 14h-13z" />
      <path d="M4.5 13h4l1.5 2.5h4L15.5 13h4" />
    </SvgIcon>
  );
}

function ArrowDownRightIcon({ size = 14 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M6 6l12 12M18 10v8h-8" />
    </SvgIcon>
  );
}

function ArrowUpRightIcon({ size = 14 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M6 18 18 6M9 6h9v9" />
    </SvgIcon>
  );
}

function RepeatIcon({ size = 15 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M4 9h13l-3-3M20 15H7l3 3" />
    </SvgIcon>
  );
}

function CardIcon({ size = 15 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <rect x="3" y="5.5" width="18" height="13" rx="2.2" />
      <path d="M3 10h18M7 15h4" />
    </SvgIcon>
  );
}

function ShieldIcon({ size = 14 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={1.8}>
      <path d="M12 3.5 19 6v5.5c0 4.2-2.7 7.4-7 9-4.3-1.6-7-4.8-7-9V6z" />
      <path d="m9 12 2.2 2.2L15.2 10" />
    </SvgIcon>
  );
}

function CircleAlertIcon({ size = 13 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5M12 16.2v.3" />
    </SvgIcon>
  );
}

const NAV_ITEMS = [
  { href: '#/ringkasan', label: 'Home', shortLabel: 'Home', icon: HomeIcon, active: true },
  { href: '#/peta', label: 'Money flow', shortLabel: 'Flow', icon: FlowIcon, active: false },
  {
    href: '#/transaksi',
    label: 'Transactions',
    shortLabel: 'Transactions',
    icon: ReceiptIcon,
    active: false,
  },
  {
    href: '#/laporan',
    label: 'Reports & data',
    shortLabel: 'Reports',
    icon: ChartIcon,
    active: false,
  },
] as const;

function Brand() {
  return (
    <span className="sy-brand" aria-label="Rekon">
      <span className="sy-brand__mark" aria-hidden="true">
        r
      </span>
      <span className="sy-brand__word">
        rekon<span>.</span>
      </span>
    </span>
  );
}

/** Home Sinyal v2: ringkasan arus kas dan pengeluaran bulanan dalam UI Inggris yang datar. */
export function HomeView({
  hasReports,
  summary,
  filters,
  filterOptions,
  locked = false,
  storageStatus = 'ready',
  error = null,
  internalTransferMinor = 0n,
  onFiltersChange,
  onClearProjectFilter,
  onRetry,
  onTransactionLink,
}: HomeViewProps) {
  const loading = storageStatus === 'loading';
  const unavailable = storageStatus === 'unavailable';
  const projectActive = filters.project !== 'semua';
  const projectLabel = filters.project === 'tanpa' ? 'No project tag' : filters.project;
  const periodLabel = monthLabel(summary.month || filters.month);
  const currency = summary.currency;
  const pendingReview = summary.coverage.pendingReviewCount;
  const badgeText = pendingReview > 99 ? '99+' : String(pendingReview);
  const rate = savingsRate(summary);
  const ringLength = 2 * Math.PI * 32;
  const projectEmpty =
    hasReports &&
    summary.hasMonthCurrencyData &&
    projectActive &&
    summary.expense.transactionCount === 0;
  const filterDisabled = locked || loading;
  const reasonActions = {
    addReport: summary.provisionalReasons.some((reason) => reason.action === 'tambah-laporan'),
    viewSource: summary.provisionalReasons.some((reason) => reason.action === 'lihat-laporan'),
    review: summary.provisionalReasons.some((reason) => reason.action === 'buka-tinjauan'),
  };

  const transactionLink = (kind: HomeTransactionKind, label = 'View transactions') => (
    <a className="sy-link" href="#/transaksi" onClick={() => onTransactionLink?.(kind)}>
      {label}
    </a>
  );

  const reviewsLink = (
    <a
      className="sy-inbox-btn"
      href="#/tinjauan"
      aria-label={pendingReview > 0 ? `Reviews, ${pendingReview} pending` : 'Reviews'}
    >
      <InboxIcon />
      <span>Reviews</span>
      <span className={`sy-count${pendingReview === 0 ? ' is-zero' : ''}`} aria-hidden="true">
        {badgeText}
      </span>
    </a>
  );

  return (
    <div className="rk rk--sinyal home-shell">
      <div className="sy-app">
        <aside className="sy-rail">
          <div className="sy-rail__inner">
            <div className="sy-rail__brand" aria-label="Rekon">
              <span className="sy-brand__mark" aria-hidden="true">
                r
              </span>
              <span className="sy-rail__word">REKON</span>
            </div>
            <nav className="sy-rail__nav" aria-label="Primary navigation">
              {NAV_ITEMS.map(({ href, label, icon: Icon, active }) => (
                <a
                  key={href}
                  className={`sy-rail__item${active ? ' is-active' : ''}`}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={20} />
                  <span>{label}</span>
                </a>
              ))}
            </nav>
            <div className="sy-rail__foot">
              <span className="sy-avatar" aria-hidden="true">
                RK
              </span>
            </div>
          </div>
        </aside>

        <div className="sy-main">
          <header className="sy-top">
            <div className="sy-top__lead">
              <span className="sy-top-brand">
                <Brand />
              </span>
              <div className="sy-top__copy">
                <span className="sy-eyebrow sy-eyebrow--dim">HOME / OVERVIEW</span>
                <h1 id="home-heading" tabIndex={-1} className="sy-top__title">
                  Monthly overview
                </h1>
              </div>
            </div>
            <div className="sy-top__tools">
              {hasReports && (
                <span className="sy-select-wrap sy-period">
                  <label className="sr-only" htmlFor="home-period">
                    Report period
                  </label>
                  <select
                    id="home-period"
                    className="sy-select"
                    aria-label="Report period"
                    value={filters.month ?? ''}
                    disabled={filterDisabled || filterOptions.months.length === 0}
                    onChange={(event) =>
                      onFiltersChange({ ...filters, month: event.target.value || null })
                    }
                  >
                    {filterOptions.months.length === 0 && <option value="">No period</option>}
                    {filterOptions.months.map((month) => (
                      <option key={month} value={month}>
                        {monthLabel(month)}
                      </option>
                    ))}
                  </select>
                </span>
              )}
              {reviewsLink}
            </div>
          </header>

          <main className="sy-content">
            {loading ? (
              <div className="sy-panel sy-state" role="status">
                <span className="spinner" aria-hidden="true" />
                <div>
                  <h2>Loading saved reports...</h2>
                  <p>Reading your local data in this browser.</p>
                </div>
              </div>
            ) : error ? (
              <div className="sy-panel sy-state sy-state--error" role="alert">
                <CircleAlertIcon size={18} />
                <div>
                  <h2>The monthly overview could not be calculated.</h2>
                  <p>Your saved data is unchanged.</p>
                  {onRetry && (
                    <button type="button" className="sy-btn" onClick={onRetry}>
                      Try again
                    </button>
                  )}
                </div>
              </div>
            ) : !hasReports ? (
              <section
                className="sy-panel sy-empty-state"
                data-empty-state="no-reports"
                aria-labelledby="home-empty-title"
              >
                <span className="sy-eyebrow">No reports yet</span>
                <h2 id="home-empty-title">Add a report to see your monthly overview</h2>
                <p>
                  Import a bank, wallet, or order history PDF. Rekon reads it locally in this
                  browser and stores only the extracted results.
                </p>
                <a className="sy-btn sy-btn--primary" href="#/laporan">
                  Add a report
                </a>
              </section>
            ) : (
              <>
                <div className="sy-filterbar" role="group" aria-label="Home filters">
                  <label className="sy-filter-field" htmlFor="home-currency">
                    <span className="sy-filter-label">Currency</span>
                    <span className="sy-select-wrap">
                      <select
                        id="home-currency"
                        className="sy-select"
                        value={filters.currency}
                        disabled={filterDisabled}
                        onChange={(event) =>
                          onFiltersChange({ ...filters, currency: event.target.value })
                        }
                      >
                        {filterOptions.currencies.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    </span>
                  </label>
                  <label className="sy-filter-field" htmlFor="home-project">
                    <span className="sy-filter-label">Project tag</span>
                    <span className="sy-select-wrap">
                      <select
                        id="home-project"
                        className="sy-select"
                        value={filters.project}
                        disabled={filterDisabled}
                        onChange={(event) =>
                          onFiltersChange({ ...filters, project: event.target.value })
                        }
                      >
                        <option value="semua">All transactions</option>
                        <option value="tanpa">No project tag</option>
                        {filterOptions.projectTags.map((tag) => (
                          <option key={tag} value={tag}>
                            {tag}
                          </option>
                        ))}
                      </select>
                    </span>
                  </label>
                  {projectActive && (
                    <button
                      type="button"
                      className="sy-btn sy-btn--ghost sy-clear-filter"
                      onClick={onClearProjectFilter}
                      disabled={filterDisabled}
                    >
                      Clear project filter
                    </button>
                  )}
                  <p className="sy-filter-note">
                    Cash flow covers all transactions for {periodLabel} in {currency}. Project tag
                    filters Spending only.
                  </p>
                </div>

                {unavailable && (
                  <div className="sy-notice" role="status">
                    <strong>Browser storage is unavailable.</strong>
                    <p>Changes last only until this tab closes.</p>
                  </div>
                )}

                {summary.provisionalReasons.length > 0 && (
                  <section
                    className="sy-provisional"
                    data-provisional="true"
                    aria-labelledby="home-provisional-title"
                  >
                    <div className="sy-provisional__head">
                      <CircleAlertIcon size={16} />
                      <div>
                        <span className="sy-eyebrow sy-eyebrow--amber">Provisional totals</span>
                        <h2 id="home-provisional-title">Some figures may still change</h2>
                      </div>
                    </div>
                    <ul className="sy-provisional__list">
                      {summary.provisionalReasons.map((reason, index) => (
                        <li key={`${reason.kind}-${index}`}>
                          <p>{provisionalCopy(reason, summary)}</p>
                          {reason.reportFiles && reason.reportFiles.length > 0 && (
                            <p className="sy-provisional__files">
                              Affected files: {reportFilesSummary(reason.reportFiles)}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                    {(reasonActions.addReport ||
                      reasonActions.viewSource ||
                      reasonActions.review) && (
                      <div className="sy-provisional__actions">
                        {reasonActions.addReport && (
                          <a className="sy-btn" href="#/laporan">
                            Add a report
                          </a>
                        )}
                        {reasonActions.viewSource && (
                          <a className="sy-btn" href="#/laporan">
                            View source reports
                          </a>
                        )}
                        {reasonActions.review && (
                          <a className="sy-btn" href="#/tinjauan">
                            Open Review
                          </a>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {!summary.hasMonthCurrencyData ? (
                  <section
                    className="sy-panel sy-empty-state"
                    data-empty-state="no-transactions"
                    aria-labelledby="home-no-data-title"
                  >
                    <span className="sy-eyebrow">No transactions</span>
                    <h2 id="home-no-data-title">No transactions for this selection</h2>
                    <p>
                      There are no {currency} transactions in {periodLabel}.
                    </p>
                    <div className="sy-empty-actions">
                      {filterOptions.months.length > 1 && (
                        <button
                          type="button"
                          className="sy-btn"
                          onClick={() => document.getElementById('home-period')?.focus()}
                        >
                          Change month
                        </button>
                      )}
                      {filterOptions.currencies.length > 1 && (
                        <button
                          type="button"
                          className="sy-btn"
                          onClick={() => document.getElementById('home-currency')?.focus()}
                        >
                          Change currency
                        </button>
                      )}
                      {filterOptions.months.length <= 1 && filterOptions.currencies.length <= 1 && (
                        <a className="sy-btn sy-btn--primary" href="#/laporan">
                          Add a report
                        </a>
                      )}
                    </div>
                  </section>
                ) : (
                  <>
                    <section className="sy-hero-row" aria-label="Cash flow summary">
                      <article className="sy-panel sy-flow">
                        <div className="sy-flow__copy">
                          <div className="sy-kicker">
                            <span className="sy-live" aria-hidden="true" />
                            Net cash flow
                            <span className="sy-kicker__sep">/</span>
                            <span className="home-period-label">{periodLabel.toUpperCase()}</span>
                          </div>
                          <div className="sy-flow__figure">
                            <span
                              className="sy-flow__number home-net-value"
                              data-metric="net-cash-flow"
                            >
                              {formatSignedHomeMoney(summary.cashFlow.combined.netMinor, currency)}
                            </span>
                          </div>
                          <div className="sy-flow__meta">
                            <span className="sy-flow__plain">
                              {formatHomeMoney(summary.cashFlow.combined.inflowMinor, currency)} in,{' '}
                              {formatHomeMoney(summary.cashFlow.combined.outflowMinor, currency)}{' '}
                              out.
                            </span>
                          </div>
                          <p className="sy-flow__note">
                            Internal transfers are excluded from Cash in and Cash out. Card
                            principal repayments count as Cash out when paid.
                          </p>
                          <p className="sy-flow__plain home-income-note">
                            Cash in includes {formatHomeMoney(summary.income.totalMinor, currency)}{' '}
                            of income and{' '}
                            {formatHomeMoney(summary.interestFee.incomingMinor, currency)} of
                            interest received.
                          </p>
                          <dl className="sy-mini">
                            <div>
                              <dt>
                                <ArrowDownRightIcon />
                                Cash in
                              </dt>
                              <dd className="home-cash-in" data-metric="cash-in">
                                {formatHomeMoney(summary.cashFlow.combined.inflowMinor, currency)}
                              </dd>
                            </div>
                            <div>
                              <dt>
                                <ArrowUpRightIcon />
                                Cash out
                              </dt>
                              <dd className="home-cash-out" data-metric="cash-out">
                                {formatHomeMoney(summary.cashFlow.combined.outflowMinor, currency)}
                              </dd>
                            </div>
                            <div>
                              <dt>Savings rate</dt>
                              <dd className="home-savings-rate">
                                {rate === null ? '—' : `${rate}%`}
                              </dd>
                            </div>
                          </dl>
                          <div className="sy-panel__link-row">{transactionLink('semua')}</div>
                        </div>
                      </article>

                      <div className="sy-side">
                        <article className="sy-panel sy-untracked">
                          <div className="sy-untracked__head">
                            <span className="sy-eyebrow sy-eyebrow--amber">
                              <CircleAlertIcon />
                              Untracked funds
                            </span>
                            <span
                              className={`sy-tag${summary.untracked.totalMinor === 0n ? ' sy-tag--clear' : ''}`}
                            >
                              {summary.untracked.totalMinor === 0n ? 'CLEAR' : 'NEEDS REVIEW'}
                            </span>
                          </div>
                          <div className="sy-untracked__amount" data-metric="untracked">
                            {formatHomeMoney(summary.untracked.totalMinor, currency)}
                          </div>
                          <p>
                            {summary.untracked.totalMinor === 0n
                              ? 'No loose funds. Every withdrawal has a known destination or category.'
                              : 'Cash withdrawals and wallet top-ups without spending details. Not counted as Spending.'}
                          </p>
                          <div className="sy-untracked__meta">
                            <span>{plural(summary.untracked.transactionCount, 'transaction')}</span>
                            <span>·</span>
                            <span>Not counted as Spending</span>
                          </div>
                          <div className="sy-panel__link-row">
                            {transactionLink('dana-belum-terlacak', 'View untracked')}
                          </div>
                        </article>

                        <article className="sy-panel sy-health">
                          <div className="sy-health__ring">
                            <svg viewBox="0 0 84 84" aria-hidden="true">
                              <circle cx="42" cy="42" r="32" className="sy-ring__track" />
                              <circle
                                cx="42"
                                cy="42"
                                r="32"
                                className="sy-ring__value"
                                strokeDasharray={ringLength}
                                strokeDashoffset={
                                  ringLength * (1 - Math.max(0, Math.min(100, rate ?? 0)) / 100)
                                }
                              />
                            </svg>
                            <span className="sy-health__center">
                              <strong>{rate === null ? '—' : `${rate}%`}</strong>
                            </span>
                          </div>
                          <div className="sy-health__copy">
                            <span className="sy-eyebrow">Savings rate</span>
                            <h2>
                              {rate === null
                                ? 'No cash in.'
                                : rate >= 30
                                  ? 'Healthy.'
                                  : 'Needs a look.'}
                            </h2>
                            <p>
                              {rate === null
                                ? 'Cash in is zero for this selection.'
                                : rate >= 30
                                  ? 'Above your 30% monthly target.'
                                  : 'Below your 30% monthly target.'}
                            </p>
                          </div>
                        </article>
                      </div>
                    </section>

                    <section className="sy-mid-row">
                      <article className="sy-panel sy-cats" aria-labelledby="home-spending-title">
                        <div className="sy-panel__head">
                          <div>
                            <span className="sy-eyebrow">Where your money went</span>
                            <h2 id="home-spending-title">Spending</h2>
                          </div>
                          <div className="sy-cats__total">
                            <span>Total</span>
                            <strong className="home-spending-total" data-metric="spending">
                              {formatHomeMoney(summary.expense.totalMinor, currency)}
                            </strong>
                          </div>
                        </div>
                        <p className="sy-panel__sub">
                          {plural(summary.expense.transactionCount, 'transaction')}
                          {projectActive ? ` · Project tag: ${projectLabel}` : ''}
                        </p>
                        {projectEmpty ? (
                          <div className="sy-inline-empty" data-empty-state="no-project-spending">
                            <p>
                              No Spending for project tag &quot;{projectLabel}&quot; in{' '}
                              {periodLabel}.
                            </p>
                            <button
                              type="button"
                              className="sy-btn sy-btn--small"
                              onClick={onClearProjectFilter}
                              disabled={filterDisabled}
                            >
                              Clear project filter
                            </button>
                          </div>
                        ) : summary.expense.categories.length === 0 ? (
                          <p className="sy-panel__muted">No categorized Spending this month.</p>
                        ) : (
                          <>
                            <div className="sy-stackbar" aria-hidden="true">
                              {summary.expense.categories.map((category) => {
                                const meta = categoryMeta(
                                  category.categoryId,
                                  category.categoryName,
                                );
                                return (
                                  <span
                                    key={category.categoryId}
                                    style={{
                                      flexGrow: Math.max(1, category.percentage),
                                      background: meta.color,
                                    }}
                                  />
                                );
                              })}
                            </div>
                            <ul className="sy-catlist">
                              {summary.expense.categories.map((category) => {
                                const meta = categoryMeta(
                                  category.categoryId,
                                  category.categoryName,
                                );
                                return (
                                  <li key={category.categoryId} className="sy-cat">
                                    <span
                                      className="sy-cat__dot"
                                      style={{ background: meta.color }}
                                      aria-hidden="true"
                                    />
                                    <span className="sy-cat__name">{meta.label}</span>
                                    <span className="sy-cat__track" aria-hidden="true">
                                      <span
                                        className="sy-cat__fill"
                                        style={{
                                          width: `${Math.min(100, category.barWidth)}%`,
                                          background: meta.color,
                                        }}
                                      />
                                    </span>
                                    <span className="sy-cat__num">
                                      {formatHomeMoney(category.amountMinor, currency)}
                                    </span>
                                    <span className="sy-cat__pct">{category.percentage}%</span>
                                  </li>
                                );
                              })}
                            </ul>
                          </>
                        )}
                        <div className="sy-panel__link-row">
                          {transactionLink('pengeluaran', 'View spending transactions')}
                        </div>
                      </article>

                      <article className="sy-panel sy-other">
                        <div className="sy-panel__head">
                          <div>
                            <span className="sy-eyebrow">Outside spending</span>
                            <h2>Not spending, still tracked</h2>
                          </div>
                          <span className="sy-other__glyph" aria-hidden="true">
                            <CardIcon size={18} />
                          </span>
                        </div>
                        <ul className="sy-other__list">
                          <li>
                            <span className="sy-other__label">
                              <RepeatIcon />
                              <span className="sy-other__title">Internal transfer</span>
                              <small>Moving between accounts</small>
                            </span>
                            <strong>{formatHomeMoney(internalTransferMinor, currency)}</strong>
                          </li>
                          <li>
                            <span className="sy-other__label">
                              <CardIcon />
                              <span className="sy-other__title">Card principal repayment</span>
                              <small>Paying down card debt</small>
                            </span>
                            <strong>
                              {formatHomeMoney(summary.cashFlow.principalRepaymentMinor, currency)}
                            </strong>
                          </li>
                        </ul>
                        <p className="sy-other__note">
                          Neither one inflates Spending. Card principal repayments count as Cash out
                          when paid; internal transfers are excluded from cash flow too.
                        </p>
                        <div className="sy-panel__link-row sy-panel__link-row--split">
                          {transactionLink('transfer-internal', 'View internal transfers')}
                          {transactionLink('pelunasan-pokok', 'View card repayments')}
                        </div>
                      </article>
                    </section>

                    <section className="sy-bottom-row">
                      <article
                        className="sy-panel sy-interest"
                        aria-labelledby="home-interest-title"
                      >
                        <div className="sy-panel__head">
                          <div>
                            <span className="sy-eyebrow">Interest &amp; fees</span>
                            <h2 id="home-interest-title">Interest &amp; fees</h2>
                          </div>
                        </div>
                        {summary.interestFee.rows.length === 0 ? (
                          <p className="sy-panel__muted">No interest or fees this month.</p>
                        ) : (
                          <dl className="sy-interest-list">
                            {summary.interestFee.rows.map((item) => (
                              <div key={item.kind} className="sy-interest-row">
                                <dt>{INTEREST_LABELS[item.kind] ?? item.label}</dt>
                                <dd className={item.direction === 'in' ? 'is-in' : 'is-out'}>
                                  {item.direction === 'in' ? '+' : '-'}
                                  {formatHomeMoney(item.amountMinor, currency)}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}
                        <p className="sy-panel__muted">
                          Outgoing amounts are already included in Spending; incoming interest adds
                          to Cash in.
                        </p>
                        <div className="sy-panel__link-row">
                          {transactionLink('bunga-biaya', 'View interest & fees')}
                        </div>
                      </article>

                      <article
                        className="sy-panel sy-accounts"
                        aria-labelledby="home-accounts-title"
                      >
                        <div className="sy-panel__head">
                          <div>
                            <span className="sy-eyebrow">Cash flow by account</span>
                            <h2 id="home-accounts-title">Cash flow by account</h2>
                          </div>
                        </div>
                        {summary.cashFlow.accounts.length === 0 ? (
                          <p className="sy-panel__muted">No cash movement this month.</p>
                        ) : (
                          <div
                            className="sy-table-scroll"
                            role="region"
                            aria-label="Cash flow by account"
                            tabIndex={0}
                          >
                            <table className="sy-table">
                              <thead>
                                <tr>
                                  <th scope="col">Account</th>
                                  <th scope="col" className="sy-num">
                                    Cash in
                                  </th>
                                  <th scope="col" className="sy-num">
                                    Cash out
                                  </th>
                                  <th scope="col" className="sy-num">
                                    Net
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {summary.cashFlow.accounts.map((account) => (
                                  <tr key={account.accountKey}>
                                    <th scope="row">
                                      {account.label}
                                      {account.isCard && (
                                        <span className="sy-card-chip">Credit card</span>
                                      )}
                                    </th>
                                    <td className="sy-num is-in">
                                      {formatHomeMoney(account.inflowMinor, currency)}
                                    </td>
                                    <td className="sy-num is-out">
                                      {formatHomeMoney(account.outflowMinor, currency)}
                                    </td>
                                    <td className="sy-num">
                                      {formatSignedHomeMoney(account.netMinor, currency)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </article>
                    </section>

                    <footer className="sy-coverage">
                      <div className="sy-coverage__copy">
                        <ShieldIcon />
                        <div>
                          <h2>Based on {plural(summary.coverage.reportCount, 'report')}</h2>
                          <p>
                            {pendingReview > 0
                              ? `${pendingReview} ${pendingReview === 1 ? 'item needs' : 'items need'} your review`
                              : 'Nothing needs your review'}
                          </p>
                        </div>
                      </div>
                      <div className="sy-coverage__actions">
                        <a className="sy-link" href="#/laporan">
                          View reports
                        </a>
                        {pendingReview > 0 ? (
                          <a className="sy-btn" href="#/tinjauan">
                            Open Review
                          </a>
                        ) : (
                          <button
                            type="button"
                            className="sy-btn"
                            disabled
                            title="Nothing needs review."
                          >
                            Open Review
                          </button>
                        )}
                      </div>
                    </footer>
                  </>
                )}
              </>
            )}
          </main>

          <footer className="sy-foot">
            <span>REKON / LOCAL DATA ONLY</span>
            <span>NO UPLOAD · NO TELEMETRY</span>
          </footer>
        </div>
      </div>

      <nav className="sy-bottomnav" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ href, shortLabel, icon: Icon, active }) => (
          <a
            key={href}
            className={`sy-bottomnav__item${active ? ' is-active' : ''}`}
            href={href}
            aria-current={active ? 'page' : undefined}
          >
            <Icon size={19} />
            <span>{shortLabel}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
