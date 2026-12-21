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

interface EstimateCurrencyTotal {
  currency: CurrencyCode;
  orders: number;
  /** Jumlah total pesanan perkiraan (nilai absolut) dalam satuan terkecil. */
  totalMinor: bigint;
}

/** Ringkasan perkiraan pesanan Gojek, terpisah penuh dari bucket terverifikasi. */
export interface EstimateSummary {
  reports: number;
  orders: number;
  fileNames: string[];
  currencies: EstimateCurrencyTotal[];
}

export interface BatchSummary {
  files: number;
  pages: number;
  verified: VerdictBucket;
  mismatch: VerdictBucket;
  unverified: VerdictBucket;
  rejected: VerdictBucket;
  estimates: EstimateSummary;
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
 * Menentukan nasib satu berkas laporan mutasi. Hanya hasil tanpa peringatan yang
 * dianggap terverifikasi; selisih, data belum lengkap, dan berkas ditolak dipisah.
 * Berkas perkiraan (riwayat pesanan Gojek) tidak pernah dianggap terverifikasi.
 */
export function classifyResult(result: ImportResult): Verdict {
  if (REJECTED_STATUSES.has(result.status) || result.statements.length === 0) return 'rejected';
  if (isEstimateResult(result)) return 'unverified';
  if (result.warnings.some((warning) => MISMATCH_CODES.has(warning.code))) return 'mismatch';
  if (result.status !== 'ok' || result.warnings.length > 0) return 'unverified';
  return 'verified';
}

/**
 * True bila hasil hanya berisi Statement perkiraan (riwayat pesanan Gojek).
 * Berkas gagal baca (statements kosong) tetap dianggap laporan biasa agar masuk kartu Ditolak.
 */
export function isEstimateResult(result: ImportResult): boolean {
  return (
    result.statements.length > 0 &&
    result.statements.every((statement) => statement.kind === 'estimate')
  );
}

/** Menjumlahkan pesanan perkiraan per mata uang tanpa pernah menyentuh total terverifikasi. */
export function summarizeEstimates(results: ImportResult[]): EstimateSummary {
  const fileNames: string[] = [];
  let orders = 0;
  const currencyMap = new Map<CurrencyCode, EstimateCurrencyTotal>();
  for (const result of results) {
    if (!isEstimateResult(result)) continue;
    fileNames.push(result.fileName);
    for (const statement of result.statements) {
      for (const row of statement.rows) {
        orders += 1;
        const currency = row.amount.currency;
        const current = currencyMap.get(currency) ?? { currency, orders: 0, totalMinor: 0n };
        current.orders += 1;
        current.totalMinor += BigInt(Math.abs(row.amount.minor));
        currencyMap.set(currency, current);
      }
    }
  }
  return {
    reports: fileNames.length,
    orders,
    fileNames,
    currencies: [...currencyMap.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
  };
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
 * Meringkas batch impor laporan mutasi: jumlah berkas, transaksi, dan nominal per
 * status dan per mata uang. Riwayat pesanan Gojek (perkiraan) dipisahkan ke
 * `estimates` dan tidak pernah masuk bucket atau total terverifikasi. Nominal dari
 * berkas yang belum terverifikasi, berselisih, atau ditolak juga tidak pernah masuk
 * ke total terverifikasi.
 */
export function summarizeBatch(results: ImportResult[]): BatchSummary {
  const ledgerResults = results.filter((result) => !isEstimateResult(result));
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

  for (const result of ledgerResults) {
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
    files: ledgerResults.length,
    pages,
    verified: buckets.verified,
    mismatch: buckets.mismatch,
    unverified: buckets.unverified,
    rejected: buckets.rejected,
    estimates: summarizeEstimates(results),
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

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatTime12h(time: string): string | null {
  const trimmed = time.trim();
  const zoneMatch = /^(.*?)\s+(WIB|WITA|WIT)$/i.exec(trimmed);
  const core = zoneMatch ? (zoneMatch[1] ?? '').trim() : trimmed;
  const zone = zoneMatch ? ` ${(zoneMatch[2] ?? '').toUpperCase()}` : '';
  const match = /^(\d{1,2})[:.](\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(core);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[4]?.toUpperCase();
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59)
    return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    else if (meridiem === 'PM' && hour !== 12) hour += 12;
  } else if (hour > 23) {
    return null;
  }
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${pad2(minute)} ${hour < 12 ? 'AM' : 'PM'}${zone}`;
}

/**
 * Waktu pesanan untuk tampilan: "dd/mm/yyyy · h:mm AM/PM" dari tanggal ISO dan
 * jam lokal apa adanya (tanpa konversi zona waktu). Tanpa jam → tanggal saja.
 */
export function formatOrderTime(date: string, time?: string): string {
  const parts = parseIsoDateParts(date);
  const dateLabel = parts ? `${pad2(parts.day)}/${pad2(parts.month)}/${parts.year}` : date;
  const timeLabel = time ? formatTime12h(time) : null;
  return timeLabel ? `${dateLabel} · ${timeLabel}` : dateLabel;
}
