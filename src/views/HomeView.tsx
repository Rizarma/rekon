import { Popover } from '@base-ui/react/popover';
import { SlidersHorizontal } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { MonthlyDailyCashFlow, MonthlySummaryVM } from '../analysis/monthly';
import type { StorageStatus } from '../Data';
import type { FilterOptions, FilterState } from '../ui/filters';
import { CircleAlertIcon, SinyalShell, SvgIcon } from '../ui/SinyalShell';
import { SySelect, type SySelectOption } from '../ui/SySelect';

export type HomeTransactionKind =
  | 'semua'
  | 'pengeluaran'
  | 'pemasukan'
  | 'transfer-internal'
  | 'pelunasan-pokok'
  | 'bunga-biaya'
  | 'dana-belum-terlacak'
  | 'penarikan-tunai';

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

type ChartMetric = 'value' | 'count';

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

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const WEEKDAYS_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const CATEGORY_LABELS: Record<string, string> = {
  'makan-minum': 'Food & dining',
  transportasi: 'Transport',
  'belanja-harian': 'Everyday shopping',
  'rumah-tagihan': 'Home & bills',
  langganan: 'Subscriptions',
  kesehatan: 'Health',
  pendidikan: 'Education',
  hiburan: 'Entertainment',
  'biaya-administrasi': 'Admin fees',
  lainnya: 'Other',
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

function shortMonthLabel(month: string | null | undefined): string {
  const match = /^\d{4}-(\d{2})$/.exec(month ?? '');
  if (!match) return '';
  return MONTHS_SHORT[Number(match[1]) - 1] ?? '';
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

/** Ringkasan padat untuk tick sumbu-Y grafik harian, mis. Rp16.5M atau USD 1k. */
function formatCompactHomeMoney(minor: bigint, currency: string): string {
  const code = currency.trim().toUpperCase();
  const digits = code === 'JPY' || code === 'KRW' ? 0 : 2;
  const unit = 10n ** BigInt(digits);
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const prefix = code === 'IDR' ? 'Rp' : `${code} `;
  const sign = negative ? '-' : '';
  const tenths = (abs * 10n) / unit;
  if (tenths >= 10_000_000n) {
    const wholeMillions = tenths / 10_000_000n;
    const tenthMillions = (tenths / 1_000_000n) % 10n;
    return `${sign}${prefix}${wholeMillions}${tenthMillions === 0n ? '' : `.${tenthMillions}`}M`;
  }
  if (tenths >= 10_000n) {
    const thousands = (tenths + 5_000n) / 10_000n;
    return `${sign}${prefix}${thousands >= 1_000n ? '1M' : `${thousands}k`}`;
  }
  return `${sign}${prefix}${abs / unit}`;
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
        ? '1 outgoing transfer is still unmarked; open Needs decision to classify it.'
        : `${count} outgoing transfers are still unmarked; open Needs decision to classify them.`;
    }
    default:
      return reason.message;
  }
}

function categoryLabel(categoryId: string, fallbackName: string): string {
  return CATEGORY_LABELS[categoryId] ?? fallbackName;
}

interface ProvisionalActions {
  addReport: boolean;
  viewSource: boolean;
  review: boolean;
}

function ProvisionalDetails({
  summary,
  actions,
}: {
  summary: MonthlySummaryVM;
  actions: ProvisionalActions;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const details = detailsRef.current;
    if (!details) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (details.open && !details.contains(event.target as Node)) {
        details.open = false;
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && details.open) {
        details.open = false;
        details.querySelector<HTMLElement>('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <section
      className="sy-provisional"
      data-provisional="true"
      aria-labelledby="home-provisional-title"
    >
      <details className="sy-provisional__details" ref={detailsRef}>
        <summary className="sy-provisional__summary">
          <CircleAlertIcon size={14} />
          <span>Provisional totals</span>
          <span className="sy-provisional__count">{summary.provisionalReasons.length}</span>
          <span className="sr-only">reasons</span>
          <svg
            className="sy-provisional__chevron"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        <div
          className="sy-provisional__panel"
          role="region"
          aria-label="Provisional totals details"
        >
          <div className="sy-provisional__head">
            <CircleAlertIcon size={15} />
            <h2 id="home-provisional-title">Some figures may still change</h2>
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
          {(actions.addReport || actions.viewSource || actions.review) && (
            <div className="sy-provisional__actions">
              {actions.addReport && (
                <a className="sy-btn sy-btn--small" href="transactions?mode=sources">
                  Add a report
                </a>
              )}
              {actions.viewSource && (
                <a className="sy-btn sy-btn--small" href="transactions?mode=sources">
                  View source reports
                </a>
              )}
              {actions.review && (
                <a className="sy-btn sy-btn--small" href="transactions?mode=decisions">
                  Open decisions
                </a>
              )}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}

function ChevronLeftIcon() {
  return (
    <SvgIcon size={15} strokeWidth={2}>
      <path d="m14 6-6 6 6 6" />
    </SvgIcon>
  );
}

function ChevronRightIcon() {
  return (
    <SvgIcon size={15} strokeWidth={2}>
      <path d="m10 6 6 6-6 6" />
    </SvgIcon>
  );
}

function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2.2}>
      <path d="m5 12.5 4.2 4.2L19 7" />
    </SvgIcon>
  );
}

type WeekendPosition = 'none' | 'sat' | 'sun' | 'single';

interface ChartDay extends MonthlyDailyCashFlow {
  dow: number;
  dowLabel: string;
  dowShort: string;
  isWeekend: boolean;
  weekendPosition: WeekendPosition;
}

/** Melengkapi mutasi harian dengan hari kalender, nama hari, dan posisi akhir pekan. */
function buildChartDays(summary: MonthlySummaryVM): ChartDay[] {
  const match = /^(\d{4})-(\d{2})$/.exec(summary.month);
  const daily = summary.cashFlow.daily;
  if (!match || daily.length === 0) return [];
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const dowByDay = new Map(
    daily.map((item) => [item.day, new Date(Date.UTC(year, monthIndex, item.day)).getUTCDay()]),
  );
  const isWeekendDay = (dayNumber: number): boolean => {
    const dow = dowByDay.get(dayNumber);
    return dow === 0 || dow === 6;
  };
  return daily.map((item) => {
    const dow = dowByDay.get(item.day) ?? 0;
    const isWeekend = dow === 0 || dow === 6;
    let weekendPosition: WeekendPosition = 'none';
    if (isWeekend) {
      if (dow === 6 && isWeekendDay(item.day + 1)) weekendPosition = 'sat';
      else if (dow === 0 && isWeekendDay(item.day - 1)) weekendPosition = 'sun';
      else weekendPosition = 'single';
    }
    return {
      ...item,
      dow,
      dowLabel: WEEKDAYS_LABEL[dow] ?? '',
      dowShort: WEEKDAYS_SHORT[dow] ?? '',
      isWeekend,
      weekendPosition,
    };
  });
}

/** Hari dengan arus kas terbesar menjadi titik awal pinned strip; seri memilih hari lebih awal. */
function pickDefaultDay(days: ChartDay[]): ChartDay | null {
  let best: ChartDay | null = null;
  let bestTotal: bigint | null = null;
  for (const day of days) {
    const total = day.inflowMinor + day.outflowMinor;
    if (bestTotal === null || total > bestTotal) {
      best = day;
      bestTotal = total;
    }
  }
  return best;
}

function percentageHeight(
  value: number | bigint,
  max: number | bigint,
  minVisible: number,
): number {
  if (typeof value === 'number' && typeof max === 'number') {
    if (value <= 0 || max <= 0) return 0;
    return Math.max(minVisible, Math.round((value / max) * 100));
  }
  const numericValue = value as bigint;
  const numericMax = max as bigint;
  if (numericValue <= 0n || numericMax <= 0n) return 0;
  return Math.max(minVisible, Number((numericValue * 100n) / numericMax));
}

function flowBarShares(inflowMinor: bigint, outflowMinor: bigint): { base: number; net: number } {
  if (inflowMinor <= 0n && outflowMinor <= 0n) return { base: 0, net: 0 };
  const inflow = Number(inflowMinor);
  const outflow = Number(outflowMinor);
  const largest = Math.max(inflow, outflow);
  return {
    base: (Math.min(inflow, outflow) / largest) * 100,
    net: (Math.abs(inflow - outflow) / largest) * 100,
  };
}

function NetCashFlowCard({
  summary,
  currency,
  periodLabel,
}: {
  summary: MonthlySummaryVM;
  currency: string;
  periodLabel: string;
}) {
  const { inflowMinor, outflowMinor, netMinor } = summary.cashFlow.combined;
  const rate = savingsRate(summary);
  const isDeficit = netMinor < 0n;
  const badge =
    rate === null
      ? netMinor < 0n
        ? 'No cash in'
        : 'No cash flow'
      : isDeficit
        ? `${Math.abs(rate)}% deficit`
        : `${rate}% saved`;
  const shares = flowBarShares(inflowMinor, outflowMinor);

  return (
    <article className="hp-card hp-card--flow" aria-labelledby="home-flow-title">
      <div className="hp-flow__head">
        <h2 id="home-flow-title" className="hp-flow__label">
          Net cash flow <span aria-hidden="true">·</span>{' '}
          <span className="home-period-label">{periodLabel}</span>
        </h2>
        <div className="hp-flow__num home-net-value" data-metric="net-cash-flow">
          {formatSignedHomeMoney(netMinor, currency)}
        </div>
        <span className={`hp-flow__badge home-savings-rate${isDeficit ? ' is-neg' : ''}`}>
          {badge}
        </span>
      </div>

      <div className="hp-flowbar" aria-hidden="true">
        {shares.base > 0 && <span className="hp-flowbar__base" style={{ flexGrow: shares.base }} />}
        {shares.net > 0 && (
          <span
            className={`hp-flowbar__net${isDeficit ? ' is-neg' : ''}`}
            style={{ flexGrow: shares.net }}
          />
        )}
      </div>

      <dl className="hp-eq">
        <div>
          <dt>Cash in</dt>
          <dd className="home-cash-in" data-metric="cash-in">
            {formatHomeMoney(inflowMinor, currency)}
          </dd>
        </div>
        <div>
          <dt>Cash out</dt>
          <dd className="home-cash-out" data-metric="cash-out">
            {formatHomeMoney(outflowMinor, currency)}
          </dd>
        </div>
        <div>
          <dt>Spending</dt>
          <dd className="home-spending-total" data-metric="spending">
            {formatHomeMoney(summary.expense.totalMinor, currency)}
          </dd>
        </div>
      </dl>
    </article>
  );
}

function DailyCashFlowCard({
  days,
  activeDay,
  currency,
  shortMonth,
  metric,
  onMetricChange,
  onSelectDay,
  onTransactionLink,
}: {
  days: ChartDay[];
  activeDay: ChartDay | null;
  currency: string;
  shortMonth: string;
  metric: ChartMetric;
  onMetricChange: (next: ChartMetric) => void;
  onSelectDay: (day: number) => void;
  onTransactionLink?: (kind: HomeTransactionKind) => void;
}) {
  const isCount = metric === 'count';
  const totalTransactions = days.reduce((sum, day) => sum + day.inflowCount + day.outflowCount, 0);
  const maxInMinor = days.reduce((max, day) => (day.inflowMinor > max ? day.inflowMinor : max), 0n);
  const maxOutMinor = days.reduce(
    (max, day) => (day.outflowMinor > max ? day.outflowMinor : max),
    0n,
  );
  const maxInCount = days.reduce((max, day) => Math.max(max, day.inflowCount), 0);
  const maxOutCount = days.reduce((max, day) => Math.max(max, day.outflowCount), 0);
  const yTop = isCount ? `+${maxInCount}` : `+${formatCompactHomeMoney(maxInMinor, currency)}`;
  const yBottom = isCount ? `−${maxOutCount}` : `−${formatCompactHomeMoney(maxOutMinor, currency)}`;
  const maxIn = isCount ? maxInCount : maxInMinor;
  const maxOut = isCount ? maxOutCount : maxOutMinor;

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!activeDay || days.length === 0) return;
    const index = days.findIndex((item) => item.day === activeDay.day);
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % days.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + days.length) % days.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = days.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = days[nextIndex];
    if (!next) return;
    onSelectDay(next.day);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-day="${next.day}"]`)?.focus();
  };

  return (
    <section className="hp-card" aria-labelledby="home-daily-title">
      <div className="hp-card__head">
        <h2 id="home-daily-title">Daily cash flow</h2>
        <div className="hp-toggle" role="group" aria-label="Daily chart metric">
          <button type="button" aria-pressed={!isCount} onClick={() => onMetricChange('value')}>
            Value (In / Out)
          </button>
          <button type="button" aria-pressed={isCount} onClick={() => onMetricChange('count')}>
            Tx count
          </button>
        </div>
      </div>

      {!activeDay || days.length === 0 ? (
        <p className="hp-card__empty">No daily cash flow for this period.</p>
      ) : (
        <>
          <div className="hp-chart">
            <div className="hp-chart__meta">
              <div className="hp-legend">
                <span className="hp-legend__item">
                  <span className="hp-swatch hp-swatch--in" aria-hidden="true" />
                  {isCount ? 'In tx (up)' : 'Cash in (up)'}
                </span>
                <span className="hp-legend__item">
                  <span className="hp-swatch hp-swatch--out" aria-hidden="true" />
                  {isCount ? 'Out tx (down)' : 'Cash out (down)'}
                </span>
                <span className="hp-legend__item">
                  <span className="hp-swatch hp-swatch--weekend" aria-hidden="true" />
                  Sat–Sun
                </span>
              </div>
              <span className="hp-chart__total">
                {totalTransactions} tx in {shortMonth}
              </span>
            </div>

            <div className="hp-chart__wrap">
              <div className="hp-yaxis" aria-hidden="true">
                <span className="hp-yaxis__top">{yTop}</span>
                <span className="hp-yaxis__zero">0</span>
                <span className="hp-yaxis__bottom">{yBottom}</span>
              </div>
              <div className="hp-chart__scroll">
                <div className="hp-plot">
                  <span className="hp-zero" aria-hidden="true" />
                  <div
                    className="hp-grid"
                    style={{ '--days': days.length } as CSSProperties}
                    role="group"
                    aria-label="Daily cash flow calendar chart"
                    onKeyDown={handleKeyDown}
                  >
                    {days.map((day, index) => {
                      const selected = day.day === activeDay.day;
                      const inValue = isCount ? day.inflowCount : day.inflowMinor;
                      const outValue = isCount ? day.outflowCount : day.outflowMinor;
                      const inHeight = percentageHeight(inValue, maxIn, 12);
                      const outHeight = percentageHeight(outValue, maxOut, 10);
                      const delay = Math.min(index * 6, 140);
                      return (
                        <button
                          key={day.day}
                          type="button"
                          className="hp-day"
                          data-day={day.day}
                          data-weekend={String(day.isWeekend)}
                          data-we-pos={day.weekendPosition}
                          data-selected={String(selected)}
                          tabIndex={selected ? 0 : -1}
                          aria-pressed={selected}
                          aria-label={`${day.dowLabel}, ${shortMonth} ${day.day}${day.isWeekend ? ', weekend' : ''}: Cash in ${formatHomeMoney(day.inflowMinor, currency)} (${plural(day.inflowCount, 'transaction')}), Cash out ${formatHomeMoney(day.outflowMinor, currency)} (${plural(day.outflowCount, 'transaction')})`}
                          onClick={() => onSelectDay(day.day)}
                          onFocus={() => onSelectDay(day.day)}
                          onPointerEnter={() => onSelectDay(day.day)}
                        >
                          <span className="hp-day__stage" aria-hidden="true">
                            <span className="hp-day__half hp-day__half--in">
                              {inHeight > 0 && (
                                <span
                                  key={`in-${metric}`}
                                  className="hp-bar hp-bar--in"
                                  style={{
                                    height: `${inHeight}%`,
                                    animationDelay: `${delay}ms`,
                                  }}
                                />
                              )}
                            </span>
                            <span className="hp-day__half hp-day__half--out">
                              {outHeight > 0 && (
                                <span
                                  key={`out-${metric}`}
                                  className="hp-bar hp-bar--out"
                                  style={{
                                    height: `${outHeight}%`,
                                    animationDelay: `${delay}ms`,
                                  }}
                                />
                              )}
                            </span>
                          </span>
                          <span className="hp-day__foot" aria-hidden="true">
                            <span className="hp-day__num">{day.day}</span>
                            <span className="hp-day__dow">{day.dowShort}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="hp-pin">
            <div className="hp-pin__stats">
              <span className="hp-pin__day">
                {activeDay.dowLabel}, {shortMonth} {activeDay.day}
                {activeDay.isWeekend && <span className="hp-we-tag">Weekend</span>}
              </span>
              <span>
                In{' '}
                <strong className="hp-pin__in">
                  {formatHomeMoney(activeDay.inflowMinor, currency)}
                </strong>{' '}
                ({activeDay.inflowCount})
              </span>
              <span>
                Out <strong>{formatHomeMoney(activeDay.outflowMinor, currency)}</strong> (
                {activeDay.outflowCount})
              </span>
              <span>
                Net{' '}
                <strong>
                  {formatSignedHomeMoney(activeDay.inflowMinor - activeDay.outflowMinor, currency)}
                </strong>
              </span>
            </div>
            <a
              className="hp-action"
              href="transactions"
              onClick={() => onTransactionLink?.('semua')}
            >
              View day{' '}
              <span className="hp-action__arrow" aria-hidden="true">
                →
              </span>
            </a>
          </div>
        </>
      )}
    </section>
  );
}

function SpendingCard({
  summary,
  currency,
  periodLabel,
  projectActive,
  projectLabel,
  projectEmpty,
  filterDisabled,
  showAll,
  onToggleShowAll,
  onClearProjectFilter,
  onTransactionLink,
}: {
  summary: MonthlySummaryVM;
  currency: string;
  periodLabel: string;
  projectActive: boolean;
  projectLabel: string;
  projectEmpty: boolean;
  filterDisabled: boolean;
  showAll: boolean;
  onToggleShowAll: (next: boolean) => void;
  onClearProjectFilter: () => void;
  onTransactionLink?: (kind: HomeTransactionKind) => void;
}) {
  const categories = summary.expense.categories;
  const visibleCategories = showAll ? categories : categories.slice(0, 4);

  return (
    <article className="hp-card" aria-labelledby="home-spending-title">
      <div className="hp-card__head">
        <div className="hp-card__title">
          <h2 id="home-spending-title">Spending breakdown</h2>
          <p className="hp-card__sub">
            {plural(summary.expense.transactionCount, 'transaction')}
            {projectActive ? ` · Tag: ${projectLabel}` : ''}
          </p>
        </div>
        <div className="hp-card__tools">
          {categories.length > 4 && (
            <div className="hp-toggle" role="group" aria-label="Spending categories shown">
              <button type="button" aria-pressed={!showAll} onClick={() => onToggleShowAll(false)}>
                Top 4
              </button>
              <button type="button" aria-pressed={showAll} onClick={() => onToggleShowAll(true)}>
                All ({categories.length})
              </button>
            </div>
          )}
          <a
            className="hp-action"
            href="transactions"
            onClick={() => onTransactionLink?.('pengeluaran')}
          >
            Transactions{' '}
            <span className="hp-action__arrow" aria-hidden="true">
              →
            </span>
          </a>
        </div>
      </div>

      {projectEmpty ? (
        <div className="sy-inline-empty" data-empty-state="no-project-spending">
          <p>
            No Spending for tag &quot;{projectLabel}&quot; in {periodLabel}.
          </p>
          <button
            type="button"
            className="sy-btn sy-btn--small"
            onClick={onClearProjectFilter}
            disabled={filterDisabled}
          >
            Clear tag filter
          </button>
        </div>
      ) : categories.length === 0 ? (
        <p className="hp-card__empty">No categorized Spending this month.</p>
      ) : (
        <ul className="hp-catlist">
          {visibleCategories.map((category, index) => (
            <li
              key={category.categoryId}
              className="hp-cat"
              data-rank={index === 0 ? '0' : index === 1 ? '1' : 'other'}
            >
              <span className="hp-cat__name">
                {categoryLabel(category.categoryId, category.categoryName)}
              </span>
              <span className="hp-cat__track" aria-hidden="true">
                <span
                  className="hp-cat__fill"
                  style={{ width: `${Math.min(100, category.barWidth)}%` }}
                />
              </span>
              <span className="hp-cat__val">{formatHomeMoney(category.amountMinor, currency)}</span>
              <span className="hp-cat__pct">{category.percentage}%</span>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function AuditRail({
  summary,
  currency,
  internalTransferMinor,
  openAccountKey,
  onToggleAccount,
  onTransactionLink,
}: {
  summary: MonthlySummaryVM;
  currency: string;
  internalTransferMinor: bigint;
  openAccountKey: string | null;
  onToggleAccount: (accountKey: string) => void;
  onTransactionLink?: (kind: HomeTransactionKind) => void;
}) {
  const { untracked, withdrawal, cashFlow, interestFee } = summary;

  return (
    <aside className="hp-rail" aria-label="Accounts and reconciliation">
      <div className="hp-rail__group">
        <div className="hp-rail__eyebrow">
          <span>Needs attention</span>
        </div>
        {untracked.totalMinor > 0n ? (
          <a
            className="hp-attention"
            href="transactions"
            onClick={() => onTransactionLink?.('dana-belum-terlacak')}
          >
            <span className="hp-attention__label">
              <strong>Untracked funds</strong>
              <span>
                {plural(untracked.transactionCount, 'transaction')} without spending details
              </span>
            </span>
            <span className="hp-attention__val">
              {formatHomeMoney(untracked.totalMinor, currency)}
            </span>
          </a>
        ) : (
          <div className="hp-clear">
            <span className="hp-clear__mark" aria-hidden="true">
              <CheckIcon />
            </span>
            <span className="hp-clear__label">
              <strong>All clear</strong>
              <span>No untracked funds this month</span>
            </span>
          </div>
        )}
      </div>

      <div className="hp-rail__group">
        <div className="hp-rail__eyebrow">
          <span>By account</span>
          {cashFlow.accounts.length > 0 && <span>Click for in/out</span>}
        </div>
        {cashFlow.accounts.length === 0 ? (
          <p className="hp-rail__empty">No cash movement this month.</p>
        ) : (
          <ul className="hp-acc-list">
            {cashFlow.accounts.map((account) => {
              const open = openAccountKey === account.accountKey;
              return (
                <li key={account.accountKey}>
                  <button
                    type="button"
                    className="hp-acc"
                    aria-expanded={open}
                    onClick={() => onToggleAccount(account.accountKey)}
                  >
                    <span className="hp-acc__top">
                      <span className="hp-acc__name">
                        {account.label}
                        {account.isCard && <span className="hp-chip">Card</span>}
                      </span>
                      <span className="hp-acc__net">
                        {formatSignedHomeMoney(account.netMinor, currency)}
                      </span>
                    </span>
                    <span className="hp-acc__detail">
                      <span>In {formatHomeMoney(account.inflowMinor, currency)}</span>
                      <span>Out {formatHomeMoney(account.outflowMinor, currency)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="hp-rail__group">
        <div className="hp-rail__eyebrow">
          <span>Outside spending</span>
        </div>
        <ul className="hp-kv">
          <li>
            <a
              className="hp-kv__row"
              href="transactions"
              onClick={() => onTransactionLink?.('transfer-internal')}
            >
              <span>Internal transfers</span>
              <strong>{formatHomeMoney(internalTransferMinor, currency)}</strong>
              <span className="hp-kv__arrow" aria-hidden="true">
                →
              </span>
            </a>
          </li>
          <li>
            <a
              className="hp-kv__row"
              href="transactions"
              onClick={() => onTransactionLink?.('penarikan-tunai')}
            >
              <span>Cash withdrawals</span>
              <strong>{formatHomeMoney(withdrawal.totalMinor, currency)}</strong>
              <span className="hp-kv__arrow" aria-hidden="true">
                →
              </span>
            </a>
          </li>
          <li>
            <a
              className="hp-kv__row"
              href="transactions"
              onClick={() => onTransactionLink?.('pelunasan-pokok')}
            >
              <span>Card principal</span>
              <strong>{formatHomeMoney(cashFlow.principalRepaymentMinor, currency)}</strong>
              <span className="hp-kv__arrow" aria-hidden="true">
                →
              </span>
            </a>
          </li>
        </ul>
        <p className="hp-rail__note">
          Not counted as Spending. Cash withdrawals and card principal count as Cash out when paid;
          internal transfers are excluded from cash flow.
        </p>
      </div>

      <div className="hp-rail__group">
        <div className="hp-rail__eyebrow">
          <span>Interest &amp; fees</span>
        </div>
        {interestFee.rows.length === 0 ? (
          <p className="hp-rail__empty">No interest or fees this month.</p>
        ) : (
          <ul className="hp-kv">
            {interestFee.rows.map((row) => (
              <li key={row.kind} className="hp-kv__row hp-kv__row--static">
                <span>{INTEREST_LABELS[row.kind] ?? row.label}</span>
                <strong className={row.direction === 'in' ? 'is-in' : 'is-out'}>
                  {row.direction === 'in' ? '+' : '-'}
                  {formatHomeMoney(row.amountMinor, currency)}
                </strong>
              </li>
            ))}
          </ul>
        )}
        <p className="hp-rail__note">
          Outgoing amounts are already in Spending and Cash out; incoming interest adds to Cash in.
        </p>
        <a
          className="hp-action hp-rail__action"
          href="transactions"
          onClick={() => onTransactionLink?.('bunga-biaya')}
        >
          View interest &amp; fees{' '}
          <span className="hp-action__arrow" aria-hidden="true">
            →
          </span>
        </a>
      </div>
    </aside>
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
  const [metric, setMetric] = useState<ChartMetric>('value');
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [openAccountKey, setOpenAccountKey] = useState<string | null>(null);
  const mobileFiltersButton = useRef<HTMLButtonElement>(null);
  const filterControlsContainer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedDay(null);
    setOpenAccountKey(null);
    setShowAllCategories(false);
  }, [summary.month, summary.currency]);

  useEffect(() => {
    setShowAllCategories(false);
  }, [summary.project]);

  const loading = storageStatus === 'loading';
  const unavailable = storageStatus === 'unavailable';
  const projectActive = filters.project !== 'semua';
  const filtersActive = projectActive || filters.currency !== 'IDR';
  const projectLabel = filters.project === 'tanpa' ? 'No tag' : filters.project;
  const periodLabel = monthLabel(summary.month || filters.month);
  const shortMonth = shortMonthLabel(summary.month || filters.month);
  const currency = summary.currency;
  const pendingReview = summary.coverage.pendingReviewCount;
  const projectEmpty =
    hasReports &&
    summary.hasMonthCurrencyData &&
    projectActive &&
    summary.expense.transactionCount === 0;
  const filterDisabled = locked || loading;
  const chartDays = buildChartDays(summary);
  const activeDay = chartDays.find((day) => day.day === selectedDay) ?? pickDefaultDay(chartDays);
  const monthIndex = filters.month ? filterOptions.months.indexOf(filters.month) : -1;
  const previousMonth = monthIndex > 0 ? filterOptions.months[monthIndex - 1] : undefined;
  const nextMonth =
    monthIndex >= 0 && monthIndex < filterOptions.months.length - 1
      ? filterOptions.months[monthIndex + 1]
      : undefined;
  const periodOptions: SySelectOption[] =
    filterOptions.months.length === 0
      ? [{ value: '', label: 'No period' }]
      : filterOptions.months.map((month) => ({ value: month, label: monthLabel(month) }));
  const currencyOptions = filterOptions.currencies.map((currency) => ({
    value: currency,
    label: currency,
  }));
  const projectOptions: SySelectOption[] = [
    { value: 'semua', label: 'All tags' },
    { value: 'tanpa', label: 'No tag' },
    ...filterOptions.projectTags.map((tag) => ({ value: tag, label: tag })),
  ];
  const reasonActions = {
    addReport: summary.provisionalReasons.some((reason) => reason.action === 'tambah-laporan'),
    viewSource: summary.provisionalReasons.some((reason) => reason.action === 'lihat-laporan'),
    review: summary.provisionalReasons.some((reason) => reason.action === 'buka-tinjauan'),
  };

  const renderFilters = (idPrefix: string) => (
    <>
      <label className="hp-toolbar__filter-label" htmlFor={`${idPrefix}-currency`}>
        Currency
      </label>
      <span className="sy-select-wrap hp-toolbar__select">
        <SySelect
          id={`${idPrefix}-currency`}
          value={filters.currency}
          options={currencyOptions}
          disabled={filterDisabled}
          ariaLabel="Currency"
          onChange={(currency) => onFiltersChange({ ...filters, currency })}
        />
      </span>
      <label className="hp-toolbar__filter-label" htmlFor={`${idPrefix}-project`}>
        Tag
      </label>
      <span className="sy-select-wrap hp-toolbar__select">
        <SySelect
          id={`${idPrefix}-project`}
          className={projectActive ? 'is-filtered' : undefined}
          value={filters.project}
          options={projectOptions}
          disabled={filterDisabled}
          ariaLabel="Tag"
          onChange={(project) => onFiltersChange({ ...filters, project })}
          filterable
          filterLabel="Filter tags"
          emptyLabel="No matching tags"
        />
      </span>
      {projectActive && (
        <button
          type="button"
          className="hp-toolbar__clear"
          onClick={() => {
            onClearProjectFilter();
            document.getElementById(`${idPrefix}-project`)?.focus();
          }}
          disabled={filterDisabled}
        >
          Clear tag filter
        </button>
      )}
    </>
  );

  const focusCurrencyFilter = () => {
    const trigger = mobileFiltersButton.current;
    if (trigger?.getClientRects().length) {
      trigger.focus();
      trigger.click();
      return;
    }
    document.getElementById('home-currency')?.focus();
  };

  return (
    <SinyalShell
      view="ringkasan"
      title="Monthly overview"
      headingId="home-heading"
      pendingReview={pendingReview}
      hasReports={hasReports}
    >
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
          <h2 id="home-empty-title">Add a report to see your monthly overview</h2>
          <p>
            Import a bank, wallet, or order history PDF. Rekon reads it locally in this browser and
            stores only the extracted results.
          </p>
          <a className="sy-btn sy-btn--primary" href="transactions?mode=sources">
            Add a report
          </a>
        </section>
      ) : (
        <>
          <div className="hp-toolbar">
            <div className="hp-month-nav" role="group" aria-label="Report period navigation">
              <button
                type="button"
                className="hp-month-nav__btn"
                aria-label={
                  previousMonth ? `Previous month: ${monthLabel(previousMonth)}` : 'Previous month'
                }
                disabled={filterDisabled || !previousMonth}
                onClick={() =>
                  previousMonth && onFiltersChange({ ...filters, month: previousMonth })
                }
              >
                <ChevronLeftIcon />
              </button>
              <span className="sy-select-wrap hp-month-nav__wrap">
                <label className="sr-only" htmlFor="home-period">
                  Report period
                </label>
                <SySelect
                  id="home-period"
                  className="hp-month-nav__select"
                  value={filters.month ?? ''}
                  options={periodOptions}
                  disabled={filterDisabled || filterOptions.months.length === 0}
                  onChange={(month) => onFiltersChange({ ...filters, month: month || null })}
                />
              </span>
              <button
                type="button"
                className="hp-month-nav__btn"
                aria-label={nextMonth ? `Next month: ${monthLabel(nextMonth)}` : 'Next month'}
                disabled={filterDisabled || !nextMonth}
                onClick={() => nextMonth && onFiltersChange({ ...filters, month: nextMonth })}
              >
                <ChevronRightIcon />
              </button>
            </div>
            <div className="hp-toolbar__controls" ref={filterControlsContainer}>
              <div className="hp-toolbar__desktop-filters">{renderFilters('home')}</div>
              <Popover.Root>
                <Popover.Trigger
                  ref={mobileFiltersButton}
                  className="hp-toolbar__filter"
                  data-filtered={filtersActive ? true : undefined}
                  aria-label={filtersActive ? 'Filters, active' : undefined}
                  disabled={filterDisabled}
                >
                  <SlidersHorizontal size={15} aria-hidden="true" />
                  Filters
                </Popover.Trigger>
                <Popover.Portal container={filterControlsContainer}>
                  <Popover.Positioner
                    className="hp-filters-positioner"
                    align="end"
                    sideOffset={6}
                    collisionPadding={12}
                  >
                    <Popover.Popup className="hp-filters-popup">
                      <Popover.Title className="sr-only">Filters</Popover.Title>
                      {renderFilters('home-mobile')}
                    </Popover.Popup>
                  </Popover.Positioner>
                </Popover.Portal>
              </Popover.Root>
              {summary.provisionalReasons.length > 0 && (
                <ProvisionalDetails summary={summary} actions={reasonActions} />
              )}
            </div>
          </div>

          {unavailable && (
            <div className="sy-notice" role="status">
              <strong>Browser storage is unavailable.</strong>
              <p>Changes last only until this tab closes.</p>
            </div>
          )}

          {!summary.hasMonthCurrencyData ? (
            <section
              className="sy-panel sy-empty-state"
              data-empty-state="no-transactions"
              aria-labelledby="home-no-data-title"
            >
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
                  <button type="button" className="sy-btn" onClick={focusCurrencyFilter}>
                    Change currency
                  </button>
                )}
                {filterOptions.months.length <= 1 && filterOptions.currencies.length <= 1 && (
                  <a className="sy-btn sy-btn--primary" href="transactions?mode=sources">
                    Add a report
                  </a>
                )}
              </div>
            </section>
          ) : (
            <>
              <div className="hp-split">
                <div className="hp-primary">
                  <NetCashFlowCard
                    summary={summary}
                    currency={currency}
                    periodLabel={periodLabel}
                  />
                  <DailyCashFlowCard
                    days={chartDays}
                    activeDay={activeDay}
                    currency={currency}
                    shortMonth={shortMonth}
                    metric={metric}
                    onMetricChange={setMetric}
                    onSelectDay={setSelectedDay}
                    onTransactionLink={onTransactionLink}
                  />
                  <SpendingCard
                    summary={summary}
                    currency={currency}
                    periodLabel={periodLabel}
                    projectActive={projectActive}
                    projectLabel={projectLabel}
                    projectEmpty={projectEmpty}
                    filterDisabled={filterDisabled}
                    showAll={showAllCategories}
                    onToggleShowAll={setShowAllCategories}
                    onClearProjectFilter={onClearProjectFilter}
                    onTransactionLink={onTransactionLink}
                  />
                </div>
                <AuditRail
                  summary={summary}
                  currency={currency}
                  internalTransferMinor={internalTransferMinor}
                  openAccountKey={openAccountKey}
                  onToggleAccount={(accountKey) =>
                    setOpenAccountKey((current) => (current === accountKey ? null : accountKey))
                  }
                  onTransactionLink={onTransactionLink}
                />
              </div>
            </>
          )}
        </>
      )}
    </SinyalShell>
  );
}
