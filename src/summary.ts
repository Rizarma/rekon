import type {
  CurrencyCode,
  ImportResult,
  ImportStatus,
  Money,
  StatementPeriod,
  WarningCode,
} from './model';

const VERDICT_ORDER = ['verified', 'mismatch', 'unverified', 'rejected'] as const;

export type Verdict = (typeof VERDICT_ORDER)[number];

export interface CurrencyTotal {
  currency: CurrencyCode;
  transactions: number;
  /** Total uang masuk (kredit) dalam satuan terkecil; BigInt menjaga total batch tetap eksak. */
  creditMinor: bigint;
  /** Total uang keluar (debit), nilai absolut, dalam satuan terkecil. */
  debitMinor: bigint;
}

interface VerdictBucket {
  files: number;
  fileNames: string[];
  transactions: number;
  currencies: CurrencyTotal[];
}

interface Discrepancy {
  fileName: string;
  code: WarningCode;
  expected: Money;
  actual: Money;
  difference?: Money;
  message: string;
}

export interface BatchSummary {
  files: number;
  pages: number;
  verified: VerdictBucket;
  mismatch: VerdictBucket;
  unverified: VerdictBucket;
  rejected: VerdictBucket;
  discrepancies: Discrepancy[];
}

const MISMATCH_CODES: ReadonlySet<WarningCode> = new Set([
  'balance-mismatch',
  'total-mismatch',
  'count-mismatch',
]);

const REJECTED_STATUSES: ReadonlySet<ImportStatus> = new Set([
  'locked',
  'scan',
  'invalid',
  'unknown',
]);

/**
 * Menentukan nasib satu berkas. Hanya hasil tanpa peringatan yang dianggap
 * terverifikasi; selisih, data belum lengkap, dan berkas ditolak dipisah.
 */
export function classifyResult(result: ImportResult): Verdict {
  if (REJECTED_STATUSES.has(result.status) || result.statements.length === 0) return 'rejected';
  if (result.warnings.some((warning) => MISMATCH_CODES.has(warning.code))) return 'mismatch';
  if (result.status !== 'ok' || result.warnings.length > 0) return 'unverified';
  return 'verified';
}

function emptyBucket(): VerdictBucket {
  return { files: 0, fileNames: [], transactions: 0, currencies: [] };
}

function addAmount(map: Map<CurrencyCode, CurrencyTotal>, amount: Money): void {
  const current = map.get(amount.currency) ?? {
    currency: amount.currency,
    transactions: 0,
    creditMinor: 0n,
    debitMinor: 0n,
  };
  current.transactions += 1;
  if (amount.minor >= 0) current.creditMinor += BigInt(amount.minor);
  else current.debitMinor += -BigInt(amount.minor);
  map.set(amount.currency, current);
}

/**
 * Meringkas batch impor: jumlah berkas, transaksi, dan nominal per status dan
 * per mata uang. Nominal dari berkas yang belum terverifikasi, berselisih,
 * atau ditolak tidak pernah masuk ke total terverifikasi.
 */
export function summarizeBatch(results: ImportResult[]): BatchSummary {
  const buckets: Record<Verdict, VerdictBucket> = {
    verified: emptyBucket(),
    mismatch: emptyBucket(),
    unverified: emptyBucket(),
    rejected: emptyBucket(),
  };
  const currencyMaps: Record<Verdict, Map<CurrencyCode, CurrencyTotal>> = {
    verified: new Map(),
    mismatch: new Map(),
    unverified: new Map(),
    rejected: new Map(),
  };
  const discrepancies: Discrepancy[] = [];
  let pages = 0;

  for (const result of results) {
    pages += result.pageCount ?? 0;
    const verdict = classifyResult(result);
    const bucket = buckets[verdict];
    bucket.files += 1;
    bucket.fileNames.push(result.fileName);

    if (verdict !== 'rejected') {
      for (const statement of result.statements) {
        for (const row of statement.rows) {
          bucket.transactions += 1;
          addAmount(currencyMaps[verdict], row.amount);
        }
      }
    }

    for (const warning of result.warnings) {
      if (!warning.expected || !warning.actual) continue;
      discrepancies.push({
        fileName: result.fileName,
        code: warning.code,
        expected: warning.expected,
        actual: warning.actual,
        ...(warning.difference ? { difference: warning.difference } : {}),
        message: warning.message,
      });
    }
  }

  for (const verdict of VERDICT_ORDER) {
    buckets[verdict].currencies = [...currencyMaps[verdict].values()].sort((a, b) =>
      a.currency.localeCompare(b.currency),
    );
  }

  return {
    files: results.length,
    pages,
    verified: buckets.verified,
    mismatch: buckets.mismatch,
    unverified: buckets.unverified,
    rejected: buckets.rejected,
    discrepancies,
  };
}

const MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function monthOrdinal(month: string): number | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (!Number.isInteger(year) || monthNumber < 1 || monthNumber > 12) return null;
  return year * 12 + (monthNumber - 1);
}

function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const name = MONTH_NAMES[Number(match[2]) - 1];
  return name ? `${name} ${match[1]}` : month;
}

/** Mengubah periode terstruktur menjadi label yang mudah dibaca, atau "Tidak tersedia". */
export function formatPeriod(period?: StatementPeriod): string {
  const months = period?.months ?? [];
  if (months.length === 0) return 'Tidak tersedia';
  if (months.length === 1) return monthLabel(months[0] ?? '');

  const ordinals = months.map(monthOrdinal);
  const consecutive = ordinals.every(
    (value, index) => value !== null && (index === 0 || value === (ordinals[index - 1] ?? -1) + 1),
  );
  if (consecutive) {
    return `${monthLabel(months[0] ?? '')} – ${monthLabel(months[months.length - 1] ?? '')}`;
  }
  return months.map(monthLabel).join(', ');
}

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

interface IsoDateParts {
  year: number;
  month: number;
  day: number;
}

function parseIsoDateParts(isoDate: string | undefined): IsoDateParts | null {
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * Periode tagihan kartu kredit, mis. "26 Okt – 25 Nov 2026" atau "26 Des 2025 – 25 Jan 2026".
 * Jatuh ke format periode bulanan biasa bila tanggal awal/akhir tidak tersedia.
 */
export function formatBillingPeriod(period?: StatementPeriod): string {
  const start = parseIsoDateParts(period?.startDate);
  const end = parseIsoDateParts(period?.endDate);
  if (!start || !end) return formatPeriod(period);
  const startMonth = SHORT_MONTH_NAMES[start.month - 1] ?? '';
  const endMonth = SHORT_MONTH_NAMES[end.month - 1] ?? '';
  const startLabel = `${start.day} ${startMonth}`;
  const endLabel = `${end.day} ${endMonth}`;
  if (start.year === end.year) return `${startLabel} – ${endLabel} ${end.year}`;
  return `${startLabel} ${start.year} – ${endLabel} ${end.year}`;
}
