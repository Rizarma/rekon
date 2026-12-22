import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';

import {
  categoryName,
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
  BrandMark,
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
import { AppNav, type AppView } from './ui/AppNav';
import {
  DEFAULT_FILTERS,
  buildFilterOptions,
  normalizeFilters,
  type FilterState,
} from './ui/filters';
import { Toast, type ToastMessage } from './ui/Toast';
import { validate } from './validate';
import { HomeView, type HomeTransactionKind } from './views/HomeView';
import { PetaView } from './views/PetaView';
import { StoredRulesPanel } from './views/StoredRulesPanel';
import { TinjauanView } from './views/TinjauanView';
import { TransaksiView, type KindFilter } from './views/TransaksiView';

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

function readViewFromHash(): AppView | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash;
  if (hash === '#/tinjauan' || hash.startsWith('#/tinjauan?')) return 'tinjauan';
  if (hash === '#/transaksi' || hash.startsWith('#/transaksi?')) return 'transaksi';
  if (hash === '#/ringkasan' || hash.startsWith('#/ringkasan?')) return 'ringkasan';
  if (hash === '#/peta' || hash.startsWith('#/peta?')) return 'peta';
  if (hash === '#/laporan' || hash.startsWith('#/laporan?')) return 'laporan';
  return null;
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
  verified: { label: 'Terverifikasi', tone: 'ok' },
  mismatch: { label: 'Perlu ditinjau', tone: 'warning' },
  unverified: { label: 'Perlu ditinjau', tone: 'warning' },
  rejected: { label: 'Ditolak', tone: 'danger' },
};

const SUMMARY_BUCKETS: { verdict: Verdict; title: string; tone: StatusTone }[] = [
  { verdict: 'verified', title: 'Terverifikasi', tone: 'ok' },
  { verdict: 'mismatch', title: 'Selisih', tone: 'danger' },
  { verdict: 'unverified', title: 'Belum terverifikasi', tone: 'warning' },
  { verdict: 'rejected', title: 'Ditolak', tone: 'muted' },
];

const REJECTION_REASONS: Partial<Record<Warning['code'], string>> = {
  'ambiguous-variant': 'Varian laporan ambigu',
  'encrypted-pdf': 'Terkunci kata sandi',
  'scanned-pdf': 'PDF pindai tanpa teks',
  'unknown-format': 'Format laporan tidak dikenal',
  'invalid-pdf': 'Berkas rusak atau bukan PDF',
  'amount-overflow': 'Nominal melebihi batas hitung aman',
};

const ENTRY_TYPE_LABELS: Partial<Record<MutationEntryType, string>> = {
  transfer: 'Transfer',
  payment: 'Pembayaran',
  interest: 'Bunga',
  tax: 'Pajak',
  topup: 'Top-up',
};

const SAVE_STATE_TITLES: Record<SaveState, string | undefined> = {
  saving: undefined,
  saved: 'Tersimpan di browser ini',
  unsaved: 'Belum tersimpan di browser ini. Hasil ini akan hilang bila halaman ditutup.',
  'not-persisted': 'Berkas ini tidak punya transaksi yang bisa disimpan.',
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

function variantLabel(variant: string): string {
  if (variant === 'rekening-tahapan') return 'Rekening Tahapan';
  if (variant === 'rekening-koran') return 'Rekening Koran';
  if (variant === 'rekening-tabungan') return 'Rekening Tabungan';
  if (variant === 'format-lama') return 'Format lama';
  if (variant === 'format-baru') return 'Format baru';
  if (variant === 'e-statement') return 'E-Statement';
  if (variant === 'tagihan-bulanan') return 'Tagihan bulanan';
  if (variant === 'dompet-digital') return 'Dompet Digital';
  if (variant === 'tabungan-jago') return 'Tabungan by Jago';
  if (variant === 'riwayat-pesanan') return 'Riwayat pesanan';
  return variant;
}

/** Nama blok pernyataan: nama subrekening/blok dari berkas, atau label varian untuk laporan satu blok. */
function statementName(statement: Statement): string {
  return statement.account ?? variantLabel(statement.variant);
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
    return { tone: 'danger', label: 'Saldo tidak cocok' };
  }
  if (
    warnings.some(
      (warning) => warning.code === 'total-mismatch' || warning.code === 'count-mismatch',
    )
  ) {
    return { tone: 'warning', label: 'Total tidak cocok' };
  }
  if (warnings.some((warning) => warning.code === 'balance-unverified')) {
    return { tone: 'warning', label: 'Saldo belum terverifikasi' };
  }
  if (warnings.some((warning) => warning.code === 'no-transactions')) return null;
  if (warnings.length > 0) return { tone: 'warning', label: 'Perlu ditinjau' };
  return { tone: 'ok', label: 'Saldo cocok' };
}

function periodPhrase(period: StatementPeriod | undefined): string {
  const formatted = formatPeriod(period);
  return formatted === 'Tidak tersedia' ? 'Periode tidak tersedia' : `Periode ${formatted}`;
}

function cardPeriodPhrase(period: StatementPeriod | undefined): string {
  const formatted = formatBillingPeriod(period);
  return formatted === 'Tidak tersedia' ? 'Periode tidak tersedia' : `Periode ${formatted}`;
}

function metaLine(result: ImportResult): string {
  const parts: string[] = [];
  const statements = result.statements;
  const single = statements.length === 1 ? statements[0] : undefined;
  if (statements.length === 0) {
    parts.push('Tidak ada transaksi terbaca');
    parts.push('Periode tidak tersedia');
  } else if (single?.billing !== undefined) {
    parts.push(`${single.provider} · Kartu Kredit · ${variantLabel(single.variant)}`);
    parts.push(cardPeriodPhrase(single.period));
    parts.push(`${countTransactions(result)} transaksi`);
  } else if (statements.length > 1) {
    const providers = [...new Set(statements.map((statement) => statement.provider))];
    const variants = [...new Set(statements.map((statement) => variantLabel(statement.variant)))];
    const periods = [...new Set(statements.map((statement) => periodPhrase(statement.period)))];
    const isJenius = providers.length === 1 && providers[0] === 'Jenius';
    const isGoPay = providers.length === 1 && providers[0] === 'GoPay';
    if (isJenius) {
      parts.push('Jenius', 'Rekening', variants.join(', '));
    } else {
      parts.push(`${providers.join(', ')} · ${variants.join(', ')}`);
    }
    const accountCount = new Set(statements.map((statement) => statement.account).filter(Boolean))
      .size;
    const currencyCount = new Set(statements.map((statement) => statement.currency)).size;
    if (accountCount > 1) parts.push(`${accountCount} ${isGoPay ? 'dompet' : 'subrekening'}`);
    if (currencyCount > 1) parts.push(`${currencyCount} mata uang`);
    parts.push(periods.join(', '));
    parts.push(`${countTransactions(result)} transaksi`);
  } else {
    const providers = [...new Set(statements.map((statement) => statement.provider))].join(', ');
    const variants = [
      ...new Set(statements.map((statement) => variantLabel(statement.variant))),
    ].join(', ');
    parts.push(`${providers} · ${variants}`);
    const periods = [...new Set(statements.map((statement) => periodPhrase(statement.period)))];
    parts.push(periods.join(', '));
    parts.push(`${countTransactions(result)} transaksi`);
  }
  if (result.pageCount !== undefined) parts.push(`${result.pageCount} halaman`);
  return parts.join(' · ');
}

function dialogSubjectMeta(result: ImportResult): string {
  const statements = result.statements;
  const count = countTransactions(result);
  const single = statements.length === 1 ? statements[0] : undefined;
  if (single?.kind === 'estimate') {
    return `${single.provider} · Riwayat pesanan · ${count} pesanan`;
  }
  const total = `${count} transaksi`;
  if (statements.length === 0) return total;
  const providers = [...new Set(statements.map((statement) => statement.provider))].join(', ');
  const variants = [
    ...new Set(statements.map((statement) => variantLabel(statement.variant))),
  ].join(', ');
  if (single?.billing !== undefined) {
    return `${providers} · Kartu Kredit · ${variants} · ${total}`;
  }
  return `${providers} · ${variants} · ${total}`;
}

function rejectionReason(result: ImportResult): string {
  for (const warning of result.warnings) {
    const reason = REJECTION_REASONS[warning.code];
    if (reason) return reason;
  }
  if (result.status === 'locked') return 'Terkunci kata sandi';
  if (result.status === 'scan') return 'PDF pindai tanpa teks';
  if (result.status === 'unknown') return 'Format laporan tidak dikenal';
  if (result.status === 'invalid') return 'Berkas rusak atau bukan PDF';
  return 'Tidak dapat dibaca';
}

function StatusBadge({ verdict }: { verdict: Verdict }) {
  const meta = VERDICT_META[verdict];
  return (
    <span
      className={`status-badge status-${meta.tone}`}
      aria-label={`Status berkas: ${meta.label}`}
    >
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
        <span className="spinner spinner-xs" aria-hidden="true" /> Menyimpan…
      </span>
    );
  }
  if (state === 'saved') {
    return (
      <span className="save-state save-state-saved" title={title}>
        <CheckIcon size={13} /> Tersimpan
      </span>
    );
  }
  if (state === 'unsaved') {
    return (
      <span className="save-state save-state-unsaved" title={title}>
        <WarningIcon size={12} /> Belum tersimpan
      </span>
    );
  }
  return (
    <span className="save-state save-state-muted" title={title}>
      Tidak disimpan
    </span>
  );
}

type CardKind = 'purchase' | 'repayment' | 'interest' | 'fee';

const CARD_KIND_LABELS: Record<CardKind, string> = {
  purchase: 'Pembelian',
  repayment: 'Pelunasan',
  interest: 'Bunga',
  fee: 'Biaya',
};

const CARD_BUCKETS: { kind: CardKind; label: string; tone: string }[] = [
  { kind: 'purchase', label: 'Pembelian', tone: 'purchase' },
  { kind: 'repayment', label: 'Pelunasan', tone: 'repayment' },
  { kind: 'interest', label: 'Bunga', tone: 'interest' },
  { kind: 'fee', label: 'Biaya', tone: 'fee' },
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
              aria-label={`Buka halaman ${page} dari ${fileName}`}
              title={
                locked ? 'Tunggu proses selesai.' : 'Pilih ulang PDF asli untuk membuka halaman ini'
              }
              disabled={locked || !onOpenPage}
              onClick={() => onOpenPage?.(entryKey, page)}
            >
              Halaman {page}
            </button>
          ))}
        </span>
      ) : (
        <span className="source-page source-page-static">Halaman tidak diketahui</span>
      )}
    </td>
  );
}

function CardBreakdown({ statement }: { statement: Statement }) {
  return (
    <div className="card-breakdown" aria-label="Rincian jenis transaksi kartu kredit">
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
                <span className="dash" aria-label="tidak ada">
                  —
                </span>
              )}
            </span>
            <span className="bd-count">
              {rows.length > 0 ? `${rows.length} transaksi` : 'Tidak ada transaksi'}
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
            <th scope="col">Jenis</th>
            <th scope="col">Tanggal belanja</th>
            <th scope="col">Keterangan</th>
            <th scope="col" className="num">
              Nominal
            </th>
            <th scope="col" className="num">
              Saldo
            </th>
            <th scope="col">Sumber</th>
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
                    <span className="date-sub">Pembukuan {formatDisplayDate(row.postedDate)}</span>
                  )}
                </td>
                <td className="cell-desc">{row.description || 'Tanpa keterangan'}</td>
                <td className={`num cell-nominal nominal-${row.kind}`}>
                  {formatSignedMoney(row.amount)}
                  {row.originalAmount && (
                    <span className="cell-origin">
                      Asal {formatMoney(row.originalAmount)} ·{' '}
                      {row.exchangeRate
                        ? `kurs ${formatMoney(row.exchangeRate)}`
                        : 'kurs tidak tersedia'}
                    </span>
                  )}
                </td>
                <td className="num cell-balance">
                  {row.balance ? (
                    formatMoney(row.balance)
                  ) : (
                    <span className="missing">Tidak tersedia</span>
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
            <th scope="col">Tanggal</th>
            <th scope="col">Keterangan</th>
            <th scope="col" className="num">
              Debit
            </th>
            <th scope="col" className="num">
              Kredit
            </th>
            <th scope="col" className="num">
              Nominal
            </th>
            <th scope="col" className="num">
              Saldo
            </th>
            <th scope="col">Sumber</th>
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
                <EntryTypeTag type={row.entryType} /> {row.description || 'Tanpa keterangan'}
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
                  <span className="missing">Tidak tersedia</span>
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
  const hasAccount = Boolean(statement.account);
  const isCard = statement.billing !== undefined;
  const showBalanceFacts =
    !isCard || statement.openingBalance !== undefined || statement.closingBalance !== undefined;
  const billingPeriodText = formatBillingPeriod(statement.period);
  const caption = hasAccount
    ? `Mutasi ${name} (${statement.currency}) dari berkas ${fileName}`
    : `Mutasi rekening dari berkas ${fileName}`;
  const regionLabel = hasAccount
    ? `Tabel mutasi ${name} ${statement.currency}`
    : `Tabel mutasi rekening dari berkas ${fileName}`;
  return (
    <section
      className="statement statement-block"
      aria-label={`Mutasi ${name} ${statement.currency}`}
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
              <dt>Tanggal cetak</dt>
              <dd>
                {statement.billing?.statementDate ? (
                  formatDisplayDate(statement.billing.statementDate)
                ) : (
                  <span className="missing">Tidak tersedia</span>
                )}
              </dd>
            </div>
            <div className="fact">
              <dt>Jatuh tempo</dt>
              <dd>
                {statement.billing?.dueDate ? (
                  formatDisplayDate(statement.billing.dueDate)
                ) : (
                  <span className="missing">Tidak tersedia</span>
                )}
              </dd>
            </div>
            <div className="fact">
              <dt>Periode tagihan</dt>
              <dd>
                {billingPeriodText === 'Tidak tersedia' ? (
                  <span className="missing">Tidak tersedia</span>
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
              <dt>Saldo awal</dt>
              <dd>
                {statement.openingBalance
                  ? formatMoney(statement.openingBalance)
                  : 'Tidak tersedia'}
              </dd>
            </div>
            <span className="fact-arrow" aria-hidden="true">
              →
            </span>
            <div className="fact">
              <dt>Saldo akhir</dt>
              <dd>
                {statement.closingBalance
                  ? formatMoney(statement.closingBalance)
                  : 'Tidak tersedia'}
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
    <div className="warnings" aria-label="Catatan pemeriksaan">
      <p className="warnings-title">
        <WarningIcon />
        Catatan pemeriksaan
      </p>
      <ul>
        {warnings.map((warning, index) => (
          <li key={`${warning.code}-${index}`}>
            <span>{warning.message}</span>
            {warning.page !== undefined && (
              <span className="page-chip">Halaman {warning.page}</span>
            )}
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
      aria-label={`Hasil untuk ${result.fileName}`}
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
              <InfoIcon size={13} /> Berkas ini sudah pernah diimpor sebelumnya.
            </p>
          ) : (
            showHint && (
              <p className="card-hint">
                <InfoIcon size={13} /> Halaman sumber bisa dibuka dengan memilih ulang PDF aslinya.
              </p>
            )
          )}
          {visibleStatements.length > 0 && currencyCount > 1 && (
            <p className="file-note">
              {currencyCount} mata uang ditampilkan di blok terpisah dan tidak dijumlahkan.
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
          className="btn-danger-quiet card-delete"
          onClick={() => onRequestDelete?.(entry.key)}
          disabled={locked || !onRequestDelete}
          title={locked ? 'Tunggu proses selesai.' : undefined}
        >
          <TrashIcon size={14} />
          Hapus laporan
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
              <strong>Tidak ada transaksi untuk ditampilkan.</strong>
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
          <span>{total.transactions} transaksi</span>
          <span>Masuk {formatMinor(total.creditMinor, total.currency)}</span>
          <span>Keluar {formatMinor(total.debitMinor, total.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function BatchSummaryPanel({ summary }: { summary: BatchSummary }) {
  return (
    <section className="batch-summary" aria-label="Ringkasan mutu hasil impor">
      {SUMMARY_BUCKETS.map(({ verdict, title, tone }) => {
        const bucket = summary[verdict];
        return (
          <article
            key={verdict}
            className={`summary-bucket summary-bucket-${tone}`}
            aria-label={`${title}: ${bucket.files} berkas`}
          >
            <header className="summary-bucket-head">
              <h3>{title}</h3>
              <span className="summary-files">{bucket.files} berkas</span>
            </header>
            {verdict === 'rejected' ? (
              <p className="summary-note">
                {bucket.files > 0
                  ? 'Tidak ada transaksi dari berkas ini yang dipakai.'
                  : 'Tidak ada berkas yang ditolak.'}
              </p>
            ) : (
              <>
                <p className="summary-note">{bucket.transactions} transaksi</p>
                <CurrencyLines totals={bucket.currencies} />
              </>
            )}
            {verdict === 'mismatch' && summary.discrepancies.length > 0 && (
              <ul className="summary-discrepancies" aria-label="Rincian selisih">
                {summary.discrepancies.map((discrepancy, index) => (
                  <li key={`${discrepancy.fileName}-${discrepancy.code}-${index}`}>
                    <strong>{discrepancy.fileName}</strong>
                    <span>Diharapkan {formatMoney(discrepancy.expected)}</span>
                    <span>Tercatat {formatMoney(discrepancy.actual)}</span>
                    {discrepancy.difference && (
                      <span>Selisih {formatSignedMoney(discrepancy.difference)}</span>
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
    `${summary.files} berkas`,
    ...(summary.pages > 0 ? [`${summary.pages} halaman`] : []),
  ];

  return (
    <>
      <div className="results-head">
        <div>
          <p className="eyebrow">Hasil pembacaan</p>
          <h2 id="results-heading" tabIndex={-1}>
            Mutasi dari berkas Anda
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
          Membaca berkas berikutnya…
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
    'Riwayat pesanan',
    visibleOrders !== undefined && orderCount !== totalCount
      ? `${orderCount} dari ${totalCount} pesanan masih perkiraan`
      : `${orderCount} pesanan`,
  ];
  if (result.pageCount !== undefined) metaParts.push(`${result.pageCount} halaman`);
  return (
    <article
      className="estimate-card"
      aria-label={`Perkiraan pesanan Gojek dari ${result.fileName}`}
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
              <InfoIcon size={13} /> Berkas ini sudah pernah diimpor sebelumnya.
            </p>
          )}
        </div>
        <div className="result-status">
          <SaveStateChip state={entry.saveState} />
        </div>
        <button
          type="button"
          className="btn-danger-quiet card-delete"
          onClick={() => onRequestDelete?.(entry.key)}
          disabled={locked || !onRequestDelete}
          title={locked ? 'Tunggu proses selesai.' : undefined}
        >
          <TrashIcon size={14} />
          Hapus laporan
        </button>
      </header>

      {orders.length > 0 ? (
        <div
          className="table-scroll"
          role="region"
          aria-label={`Tabel perkiraan pesanan Gojek dari ${result.fileName}`}
          tabIndex={0}
        >
          <table className="estimate-table">
            <caption className="sr-only">
              Perkiraan pesanan Gojek dari berkas {result.fileName}, tidak dihitung ke total
              terverifikasi
            </caption>
            <thead>
              <tr>
                <th scope="col">Waktu</th>
                <th scope="col">Layanan</th>
                <th scope="col">Metode</th>
                <th scope="col">No. pesanan</th>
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
                    {row.service ?? <span className="missing">Tidak tersedia</span>}
                    {separated && (
                      <span className="estimate-separated-note">
                        Ditandai terpisah dari pembayaran GoPay
                      </span>
                    )}
                  </td>
                  <td className="estimate-method">
                    {row.paymentMethod ?? <span className="missing">Tidak tersedia</span>}
                  </td>
                  <td className="estimate-order">
                    {row.externalId ?? <span className="missing">Tidak tersedia</span>}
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
              <strong>Berkas ini tidak berisi pesanan Gojek yang bisa ditampilkan.</strong>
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
    ? `${summary.orders} pesanan · ${summary.reports} laporan`
    : visibleOrderCount === 0
      ? `${totalOrderCount} pesanan sudah cocok · ${prepared.length} laporan`
      : visibleOrderCount < totalOrderCount
        ? `${visibleOrderCount} dari ${totalOrderCount} pesanan masih perkiraan · ${visibleReportCount} laporan`
        : `${visibleOrderCount} pesanan · ${prepared.length} laporan`;

  return (
    <section className="estimates-section" aria-labelledby="estimates-heading">
      <div className="estimates-head">
        <div>
          <p className="eyebrow">Di luar total terverifikasi</p>
          <h2 id="estimates-heading" tabIndex={-1}>
            Perkiraan pesanan Gojek
          </h2>
        </div>
        <div className="estimates-meta">
          <span className="badge-estimate">
            <span aria-hidden="true">≈</span> Perkiraan
          </span>
          <p className="estimates-count">{countLabel}</p>
          {visibleCurrencies.map((total) => (
            <p key={total.currency} className="estimates-total">
              Jumlah perkiraan {formatMinor(total.totalMinor, total.currency)} (di luar total
              terverifikasi)
            </p>
          ))}
        </div>
      </div>
      <p className="estimates-lead">
        Pesanan dari riwayat Gojek yang belum punya bukti pembayaran yang cocok di laporan bank atau
        dompet. Nominal di sini tidak dihitung ke total terverifikasi.
      </p>
      <div className="estimate-list">
        {prepared.map(({ entry, visibleOrders, totalOrders }) =>
          hasMatching && (visibleOrders?.length ?? 0) === 0 ? (
            <div key={entry.key} className="estimate-matched-note">
              <div className="estimate-matched-info">
                <strong className="estimate-matched-file">{entry.result.fileName}</strong>
                <p>
                  Semua {totalOrders ?? 0} pesanan di berkas ini sudah cocok dengan pembayaran
                  GoPay. Rinciannya ada di daftar transaksi.
                </p>
              </div>
              <button
                type="button"
                className="btn-danger-quiet card-delete"
                onClick={() => onRequestDelete?.(entry.key)}
                disabled={locked || !onRequestDelete}
                title={locked ? 'Tunggu proses selesai.' : undefined}
              >
                <TrashIcon size={14} />
                Hapus laporan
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
        <LockIcon size={13} /> Alamat jemput dan tujuan tidak disimpan maupun ditampilkan.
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
  const [view, setView] = useState<AppView>(() => readViewFromHash() ?? 'laporan');
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [txKindFilter, setTxKindFilter] = useState<KindFilter>('semua');
  const [selectedFlowLinkId, setSelectedFlowLinkId] = useState<string | null>(null);
  const [reviewFocusRequest, setReviewFocusRequest] = useState<'transfer' | null>(null);
  const keepTxKindRef = useRef(false);
  const defaultViewAppliedRef = useRef(false);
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

  // Rute hash Wave 2; tab yang belum siap tidak ditampilkan.
  useEffect(() => {
    const handleHash = (): void => {
      const next = readViewFromHash();
      if (next) {
        setView(next);
        if (next === 'transaksi' && !keepTxKindRef.current) setTxKindFilter('semua');
        if (next !== 'tinjauan') setReviewFocusRequest(null);
      }
      keepTxKindRef.current = false;
      pendingNavFocusRef.current = true;
      pendingReviewFocusRef.current = false;
    };
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, []);

  // Bila hash kosong setelah data selesai dimuat: Ringkasan bulanan untuk data ada, selain itu Laporan & data.
  useEffect(() => {
    if (storageStatus === 'loading' || defaultViewAppliedRef.current) return;
    defaultViewAppliedRef.current = true;
    if (readViewFromHash() === null) {
      setView(entriesRef.current.length > 0 ? 'ringkasan' : 'laporan');
    }
  }, [storageStatus]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const initial = firstViewRenderRef.current;
    firstViewRenderRef.current = false;
    document.title =
      view === 'ringkasan'
        ? 'Monthly overview - Rekon'
        : view === 'peta'
          ? 'Peta aliran dana - Rekon'
          : view === 'tinjauan'
            ? 'Tinjauan - Rekon'
            : view === 'transaksi'
              ? 'Daftar transaksi - Rekon'
              : 'Laporan & data - Rekon';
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
    document.body.classList.toggle('home-mode', view === 'ringkasan');
    return () => {
      document.body.classList.remove('home-mode');
    };
  }, [view]);

  useEffect(() => {
    if (view !== 'laporan' || !pendingPickerFocusRef.current || storageStatus === 'loading') return;
    pendingPickerFocusRef.current = false;
    dropzoneRef.current?.scrollIntoView({ block: 'center' });
    dropzoneRef.current?.focus();
  }, [view, storageStatus]);

  useEffect(() => {
    if (view !== 'tinjauan' || !pendingReviewFocusRef.current || locked || busyDecision !== null) {
      return;
    }
    pendingReviewFocusRef.current = false;
    const selector =
      '.tinjauan-view .review-card .review-primary:not([disabled]), .tinjauan-view .empty-state .btn-primary';
    document.querySelector<HTMLElement>(selector)?.focus();
  }, [
    view,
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
        const message = 'Keputusan belum tersimpan. Data lama tetap dipakai. Coba lagi.';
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
    setLiveMessage('Keputusan diurungkan. Item kembali ke Tinjauan.');
    pendingReviewFocusRef.current = true;
  };

  const decideDedupe = async (key: string, decision: 'merge' | 'separate'): Promise<void> => {
    if (busyDecisionRef.current || lockedRef.current) return;
    const nextRules = withDedupeDecision(rulesRef.current, key, decision, new Date().toISOString());
    const saved = await saveRulesChange(nextRules, key, decision);
    if (!saved) return;
    const message =
      decision === 'merge'
        ? 'Transaksi digabungkan. Semua bukti sumber tersedia.'
        : 'Kedua transaksi tetap terpisah.';
    setLiveMessage(message);
    setToast({
      message,
      actionLabel: 'Urungkan',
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
    setLiveMessage('Keputusan diurungkan. Item kembali ke Tinjauan.');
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
        ? 'Pembayaran dan pesanan sudah dicocokkan. Pengeluaran dihitung sekali.'
        : 'Pembayaran dan pesanan sudah dipisahkan.';
    setLiveMessage(message);
    setToast({
      message,
      actionLabel: 'Urungkan',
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
    setLiveMessage('Keputusan diurungkan. Item kembali ke Tinjauan.');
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
        ? 'Transfer ditandai sebagai Transfer internal.'
        : 'Transfer ditandai bukan Transfer internal.';
    setLiveMessage(message);
    setToast({
      message,
      actionLabel: 'Urungkan',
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
      'Rekening tujuan dilupakan. Transfer yang bergantung padanya kembali perlu ditinjau.',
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
    const message = `Rekening tujuan diingat. ${movedCount} transfer ditandai sebagai Transfer internal.`;
    setLiveMessage(message);
    setToast({
      message,
      actionLabel: 'Urungkan',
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
    setForgetError('Rekening tujuan belum dilupakan. Data tidak berubah. Coba lagi.');
  };

  const undoRulesSnapshot = async (previous: Rules, key: string): Promise<boolean> => {
    if (busyDecisionRef.current) return false;
    const saved = await saveRulesChange(previous, key, 'undo');
    if (!saved) return false;
    setToast(null);
    setLiveMessage('Perubahan diurungkan. Data sebelumnya dipakai kembali.');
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
        actionLabel: 'Urungkan',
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
      'Kategori untuk transaksi ini disimpan.',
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
        ? `Koreksi khusus dihapus. Kategori mengikuti aturan merchant "${merchantLabelFor(event) ?? ''}".`
        : 'Koreksi khusus dihapus. Kategori bawaan.';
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
    const message = `Aturan merchant tersimpan di browser ini.${others > 0 ? ` ${others} transaksi lain ikut diperbarui.` : ''}`;
    return commitRulesChange(previous, next, eventId, 'merchant', message, true);
  };

  const removeMerchantRuleFor = async (ruleId: string): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const previous = rulesRef.current;
    const next = removeMerchantRule(previous, ruleId);
    const saved = await saveRulesChange(next, ruleId, 'undo');
    if (!saved) return false;
    setToast(null);
    setLiveMessage('Aturan merchant dihapus.');
    return true;
  };

  const saveProjectTagFor = async (eventId: string, tagName: string | null): Promise<boolean> => {
    if (busyDecisionRef.current || lockedRef.current) return false;
    const previous = rulesRef.current;
    const next = saveProjectTag(previous, eventId, tagName);
    const canonicalTag = projectTagFor(next, eventId);
    const message = canonicalTag
      ? `Penanda proyek "${canonicalTag}" disimpan untuk transaksi ini.`
      : 'Penanda proyek dihapus dari transaksi ini.';
    return commitRulesChange(previous, next, eventId, 'tag', message, false);
  };

  const ruleDeleteTarget = ruleDeleteTargetId
    ? ((rules.merchantRules ?? []).find((item) => item.id === ruleDeleteTargetId) ?? null)
    : null;
  const ruleDeleteUsage = ruleDeleteTarget
    ? (countMerchantRuleUsage(canonicalEvents, rules, ownershipAnalysis)[ruleDeleteTarget.id] ?? 0)
    : 0;
  const ruleDeleteSubject = ruleDeleteTarget
    ? `${ruleDeleteTarget.merchantLabel} → ${categoryName(ruleDeleteTarget.categoryId) ?? 'Lainnya'}`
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
    setRuleDeleteError('Aturan merchant belum dihapus. Data tidak berubah. Coba lagi.');
  };

  const goToLaporan = (): void => {
    if (view === 'laporan') {
      if (storageStatus !== 'loading') {
        dropzoneRef.current?.scrollIntoView({ block: 'center' });
        dropzoneRef.current?.focus();
      }
      return;
    }
    pendingPickerFocusRef.current = true;
    if (typeof window !== 'undefined' && window.location.hash !== '#/laporan') {
      window.location.hash = '#/laporan';
    } else {
      setView('laporan');
    }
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
        setLiveMessage(`${savedCount} laporan tersimpan, ${remaining} laporan belum tersimpan.`);
      }
    } else if (savedCount > 0) {
      setLiveMessage(`${savedCount} laporan berhasil disimpan di browser ini.`);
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
        setLiveMessage(`${savedInBatch} laporan tersimpan di browser ini.`);
      } else if (duplicateInBatch > 0) {
        setLiveMessage('Berkas ini sudah pernah diimpor sebelumnya.');
      }
    } catch {
      if (sessionRef.current === session) {
        setGlobalError('Terjadi kendala saat membaca berkas. Coba pilih ulang berkas.');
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
            ? `Laporan ${target.result.fileName} dihapus. Tersisa ${remainingSaved} laporan tersimpan.`
            : `Laporan ${target.result.fileName} dihapus. Belum ada laporan tersimpan.`,
        );
      } else {
        setLiveMessage(`${target.result.fileName} dihapus dari daftar sesi ini.`);
      }
      pendingFocusRef.current = focusTargetAfterDelete(entriesRef.current);
      if (entriesRef.current.some((entry) => entry.saveState === 'unsaved')) {
        void retryUnsaved();
      }
    } catch {
      deletingRef.current = false;
      setDeleting(false);
      setDeleteError('Laporan belum terhapus. Data tidak berubah. Coba lagi.');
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
      setView('laporan');
      setDeleteAllOpen(false);
      setQuota(null);
      setSourceRequest(null);
      deletingRef.current = false;
      setDeleting(false);
      pendingFocusRef.current = 'storage-title';
      setLiveMessage('Semua data Rekon sudah dihapus dari browser ini.');
    } catch {
      deletingRef.current = false;
      setDeleting(false);
      setDeleteError('Data belum terhapus dan masih utuh. Coba lagi.');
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
  const goToReviewTransfers = (): void => {
    setSelectedFlowLinkId(null);
    setReviewFocusRequest('transfer');
    if (typeof window !== 'undefined') window.location.hash = '#/tinjauan';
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
      ? [`${deleteImpact.keptEvents} kejadian tetap disimpan karena masih punya bukti lain.`]
      : []),
    ...(deleteTarget
      ? (() => {
          const affectedPairs = matchingAnalysis.matchedPairs.filter(
            (pair) =>
              pair.gopay.evidence.some((evidence) => evidence.reportKey === deleteTarget.key) ||
              pair.gojek.evidence.some((evidence) => evidence.reportKey === deleteTarget.key),
          ).length;
          return affectedPairs > 0
            ? [`${affectedPairs} pasangan GoPay-Gojek dihitung ulang setelah laporan ini dihapus.`]
            : [];
        })()
      : []),
  ];

  return (
    <div
      className={`page${hasData ? ' page--has-data' : ''}${view === 'ringkasan' ? ' page--home' : ''}`}
    >
      {view !== 'ringkasan' && (
        <>
          <header className="topbar">
            <a className="brand" href="./" aria-label="Rekon, kembali ke awal">
              <BrandMark />
              <span className="brand-name">Rekon</span>
            </a>
            <div className="topbar-actions">
              <span className="privacy-pill">
                <LockIcon />
                Diproses di browser ini
              </span>
              <button type="button" className="btn-ghost topbar-add" onClick={goToLaporan}>
                <span aria-hidden="true">+</span> Tambah laporan
              </button>
            </div>
          </header>
          <AppNav view={view} pendingReview={pendingReviewCount} />
        </>
      )}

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
        <main>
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
        </main>
      ) : view === 'tinjauan' ? (
        <main>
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
        </main>
      ) : view === 'transaksi' ? (
        <main>
          <TransaksiView
            events={canonicalEvents}
            rules={rules}
            ownershipAnalysis={ownershipAnalysis}
            filters={effectiveFilters}
            filterOptions={filterOptions}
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
        </main>
      ) : (
        <main>
          <section className="hero">
            <div className="hero-copy">
              <p className="eyebrow">Pemeriksa mutasi rekening</p>
              <h1 id="laporan-heading" tabIndex={-1}>
                Periksa mutasi rekening,
                <br />
                <em>langsung dari PDF.</em>
              </h1>
              <p className="hero-lead">
                Pilih laporan rekening, dompet digital, atau riwayat pesanan Gojek berformat teks
                dari BCA, SeaBank, Jenius, GoPay, dan Gojek. Rekon menampilkan tanggal, keterangan,
                jenis mutasi, debit atau kredit, nominal presisi, dan saldo, lengkap dengan halaman
                sumbernya.
              </p>
              <ul className="hero-points">
                <li>
                  <CheckIcon /> Dibaca di browser ini
                </li>
                <li>
                  <CheckIcon /> Tanpa unggah
                </li>
                <li>
                  <CheckIcon /> Tersimpan di browser ini
                </li>
              </ul>
            </div>

            <div className="picker">
              <input
                ref={inputRef}
                id="pdf-input"
                className="sr-only"
                type="file"
                accept=".pdf,application/pdf"
                multiple
                onChange={onInputChange}
                aria-label="Pilih berkas PDF laporan rekening"
                tabIndex={-1}
              />
              <button
                ref={dropzoneRef}
                type="button"
                className={`dropzone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
                onClick={openPicker}
                onDragOver={onDragOver}
                onDragEnter={onDragOver}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                disabled={locked}
                aria-describedby="dropzone-hint"
              >
                <span className="dropzone-icon">
                  {busy ? <span className="spinner" aria-hidden="true" /> : <UploadIcon />}
                </span>
                <span className="dropzone-title">
                  {busy
                    ? 'Membaca berkas di browser ini…'
                    : dragging
                      ? 'Lepas PDF di sini'
                      : 'Pilih atau taruh PDF di sini'}
                </span>
                <span className="dropzone-sub">
                  {busy
                    ? 'Tunggu sebentar, teks dan saldo sedang diperiksa.'
                    : 'Laporan BCA, SeaBank, Jenius, GoPay, atau riwayat pesanan Gojek berformat teks, bisa beberapa berkas sekaligus'}
                </span>
                {!busy && (
                  <span className="btn-primary">
                    <UploadIcon />
                    Pilih berkas PDF
                  </span>
                )}
              </button>
              <p id="dropzone-hint" className="picker-hint">
                <LockIcon />
                PDF tidak pernah meninggalkan perangkat ini. Hasil impor tersimpan otomatis di
                browser ini dan bisa dihapus kapan saja.
              </p>
            </div>
          </section>

          {hasData && (
            <section className="next-step-strip" aria-label="Langkah berikutnya">
              <p>
                <strong>{persistedReportCount} laporan tersimpan</strong> · {pendingReviewCount}{' '}
                perlu ditinjau
              </p>
              <div className="next-step-actions">
                <a className="btn-ghost" href="#/ringkasan">
                  Lihat ringkasan
                </a>
                {pendingReviewCount > 0 ? (
                  <a className="btn-ghost" href="#/tinjauan">
                    Tinjauan ({pendingReviewCount})
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled
                    title="Tidak ada yang perlu ditinjau."
                  >
                    Tinjauan (0)
                  </button>
                )}
              </div>
            </section>
          )}

          <section className="results" aria-label="Hasil pembacaan">
            {storageStatus === 'unavailable' && (
              <div className="notice notice-warning" role="status">
                <span className="notice-icon">
                  <WarningIcon />
                </span>
                <div>
                  <strong>Penyimpanan browser tidak tersedia</strong>
                  <p>
                    Rekon tetap bisa membaca PDF, tetapi hasil impor hanya bertahan sampai halaman
                    ditutup dan tidak akan tersimpan di browser ini.
                  </p>
                </div>
              </div>
            )}

            {globalError && (
              <div className="notice notice-danger" role="alert">
                <span className="notice-icon">
                  <WarningIcon />
                </span>
                <div>
                  <strong>Berkas belum selesai dibaca.</strong>
                  <p>{globalError}</p>
                </div>
              </div>
            )}

            {busy && entries.length === 0 && (
              <div className="reading-card" role="status" aria-live="polite">
                <span className="spinner" aria-hidden="true" />
                <div>
                  <strong>Sedang membaca berkas…</strong>
                  <span>Berkas tetap di perangkat ini.</span>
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
              <p className="analysis-note" role="status">
                Setelah Deduplikasi dan Pencocokan: {canonicalEvents.length} kejadian unik ·{' '}
                {pendingReviewCount} perlu ditinjau · {matchingAnalysis.estimates.length} pesanan
                masih perkiraan · {ownershipAnalysis.untracked.length} dana belum terlacak.
              </p>
            )}

            {busy && ledgerEntries.length === 0 && estimateEntries.length > 0 && (
              <div className="reading-inline" role="status" aria-live="polite">
                <span className="spinner" aria-hidden="true" />
                Membaca berkas berikutnya…
              </div>
            )}

            {!busy && !hasData && !globalError && storageStatus !== 'loading' && (
              <section className="info-card" aria-label="Yang ditampilkan Rekon">
                <p className="eyebrow">Yang ditampilkan</p>
                <div className="info-grid">
                  <div>
                    <h2>Mutasi terbaca</h2>
                    <p>
                      Tanggal, keterangan, jenis mutasi (transfer, pembayaran, bunga, pajak), debit
                      atau kredit, nominal presisi, dan saldo bila tersedia.
                    </p>
                  </div>
                  <div>
                    <h2>Sumber tiap baris</h2>
                    <p>
                      Nama berkas dan halaman asal, termasuk keterangan yang berlanjut lintas
                      halaman.
                    </p>
                  </div>
                  <div>
                    <h2>Pemeriksaan saldo</h2>
                    <p>
                      Saldo awal ditambah mutasi dibandingkan dengan saldo akhir. Selisih ditandai,
                      tidak ditebak.
                    </p>
                  </div>
                </div>
                <p className="info-note">
                  Saat ini Rekon mengenali laporan BCA, SeaBank, Jenius, GoPay, dan riwayat pesanan
                  Gojek berformat teks. PDF pindai, terkunci, rusak, atau format lain akan diberi
                  keterangan tanpa angka tebakan.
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
        </main>
      )}

      {view !== 'ringkasan' && (
        <footer className="footer">
          <span className="footer-brand">Rekon</span>
          <span>
            Semua pembacaan terjadi di browser ini. Tidak ada berkas yang dikirim ke server. Data
            tersimpan di browser ini sampai Anda menghapusnya.
          </span>
        </footer>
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
