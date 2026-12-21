import {
  money,
  parseMoney,
  type CurrencyCode,
  type Money,
  type Page,
  type StatementPeriod,
  type TextLine,
  type Warning,
  type WarningCode,
} from '../model';

/**
 * Utilitas netral untuk adapter laporan rekening Jenius. Tidak ada aturan atau
 * cabang khusus format di sini: parser format lama dan baru berdiri sendiri di
 * jenius-old.ts dan jenius-new.ts sesuai ADR-0002.
 */

type JeniusVariant = 'format-lama' | 'format-baru';

export type JeniusVariantDetection =
  | { status: 'variant'; variant: JeniusVariant }
  | { status: 'ambiguous'; variants: JeniusVariant[] };

export type Warn = (code: WarningCode, message: string, page?: number) => void;

const JENIUS_MARKER = /\bJENIUS\b/i;
const STATEMENT_TITLE = /^[ \t]*LAPORAN\s+REKENING\b/im;

export const SALDO_LINE = /^(Saldo\s+(?:Awal|Akhir))\s*[:=]?\s*(.+)$/i;
export const PORTFOLIO_HEADING = /^Ringkasan\s+Portofolio\b/i;
export const DATE_PREFIX = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?=\s|$)/;

export const IGNORED_LINE_PATTERNS: RegExp[] = [
  /^JENIUS\b/i,
  /^LAPORAN\s+REKENING\b/i,
  /^Periode\b/i,
  /^Nama\b/i,
  /^Halaman\s+\d+\b/i,
  /^Dicetak\b/i,
  /^Mata\s+Uang\b/i,
  /^[-=_*\s]+$/,
  /\bHalaman\s+\d+\s*(?:dari|\/)\s*\d+\b/i,
];

const ACCOUNT_NAME_REJECT =
  /^(JENIUS|LAPORAN\b|Periode\b|Nama\b|Halaman\b|Dicetak\b|Mata\s+Uang\b|Saldo\b|Tanggal\b|Keterangan\b|Debit\b|Kredit\b|Nominal\b|Ringkasan\b)/i;

const MONTH_NUMBERS: Record<string, number> = {
  JANUARI: 1,
  JANUARY: 1,
  JAN: 1,
  FEBRUARI: 2,
  FEBRUARY: 2,
  FEB: 2,
  MARET: 3,
  MARCH: 3,
  MAR: 3,
  APRIL: 4,
  APR: 4,
  MEI: 5,
  MAY: 5,
  JUNI: 6,
  JUNE: 6,
  JUN: 6,
  JULI: 7,
  JULY: 7,
  JUL: 7,
  AGUSTUS: 8,
  AUGUST: 8,
  AGU: 8,
  AUG: 8,
  SEPTEMBER: 9,
  SEPT: 9,
  SEP: 9,
  OKTOBER: 10,
  OCTOBER: 10,
  OKT: 10,
  OCT: 10,
  NOVEMBER: 11,
  NOPEMBER: 11,
  NOV: 11,
  DESEMBER: 12,
  DECEMBER: 12,
  DES: 12,
  DEC: 12,
};

interface MonthYear {
  year: number;
  month: number;
}

export function allText(pages: Page[]): string {
  return pages.map((page) => page.lines.map((line) => line.text).join('\n')).join('\n');
}

export function normalizeLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function lineTokens(line: TextLine): string[] {
  return line.text
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .map((token) => token.replace(/[:.=]+$/g, ''))
    .filter(Boolean);
}

export function looksLikeAmount(text: string): boolean {
  return /^[+(-]?\d[\d.,\s]*\)?-?$/.test(text);
}

export function describe(parts: string[]): string {
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function parseStatementAmount(raw: string, currency: CurrencyCode): Money | null {
  const token = /[-+]?\(?\d[\d.,]*\)?-?/.exec(raw)?.[0];
  if (!token) return null;
  const parsed = parseMoney(token, currency);
  return parsed ? money(Math.abs(parsed.minor), currency) : null;
}

export function buildIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (monthDays === undefined || day > monthDays) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseYearToken(token: string): number | null {
  let year = Number(token);
  if (token.length === 2) year += 2000;
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  return year;
}

function monthNumber(name: string): number | null {
  return MONTH_NUMBERS[name.toUpperCase()] ?? null;
}

function monthsBetween(start: MonthYear, end: MonthYear): MonthYear[] | null {
  const from = start.year * 12 + (start.month - 1);
  const to = end.year * 12 + (end.month - 1);
  if (to < from || to - from > 11) return null;
  const months: MonthYear[] = [];
  for (let key = from; key <= to; key += 1) {
    months.push({ year: Math.floor(key / 12), month: (key % 12) + 1 });
  }
  return months;
}

function parsePeriodRaw(raw: string): MonthYear[] {
  const numeric =
    /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\s*(?:-|s\.?d\.?|sampai|hingga)\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i.exec(
      raw,
    );
  if (numeric) {
    const yearStart = parseYearToken(numeric[3] ?? '');
    const yearEnd = parseYearToken(numeric[6] ?? '');
    const months =
      yearStart === null || yearEnd === null
        ? null
        : monthsBetween(
            { year: yearStart, month: Number(numeric[2]) },
            { year: yearEnd, month: Number(numeric[5]) },
          );
    if (months) return months;
  }
  const named =
    /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*(?:-|s\.?d\.?|sampai|hingga)\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i.exec(
      raw,
    );
  if (named) {
    const yearStart = parseYearToken(named[3] ?? '');
    const yearEnd = parseYearToken(named[6] ?? '');
    const monthStart = monthNumber(named[2] ?? '');
    const monthEnd = monthNumber(named[5] ?? '');
    const months =
      yearStart === null || yearEnd === null || monthStart === null || monthEnd === null
        ? null
        : monthsBetween({ year: yearStart, month: monthStart }, { year: yearEnd, month: monthEnd });
    if (months) return months;
  }
  const singleNamed = /([A-Za-z]+)\s+(\d{4})/.exec(raw);
  if (singleNamed) {
    const month = monthNumber(singleNamed[1] ?? '');
    const year = parseYearToken(singleNamed[2] ?? '');
    if (month !== null && year !== null) return [{ year, month }];
  }
  const singleNumeric = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(raw);
  if (singleNumeric) {
    const year = parseYearToken(singleNumeric[3] ?? '');
    const month = Number(singleNumeric[2]);
    if (year !== null && month >= 1 && month <= 12) return [{ year, month }];
  }
  return [];
}

export function parseJeniusPeriod(text: string): StatementPeriod | undefined {
  const match = /^[ \t]*PERIODE\b\s*[:=]?\s*([^\n]+)/im.exec(text);
  const raw = match?.[1]?.trim();
  if (!raw) return undefined;
  const months = parsePeriodRaw(raw);
  if (months.length === 0) return undefined;
  return {
    months: months.map((entry) => `${entry.year}-${String(entry.month).padStart(2, '0')}`),
    raw,
  };
}

export function isLikelyAccountName(text: string): boolean {
  if (!text || text.length > 60) return false;
  if (/[\d:·]/.test(text)) return false;
  if (ACCOUNT_NAME_REJECT.test(text)) return false;
  if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(text))) return false;
  return true;
}

export function makeWarning(code: WarningCode, message: string, page?: number): Warning {
  return page === undefined
    ? { code, message, severity: 'warning' }
    : { code, message, severity: 'warning', page };
}

/**
 * Penanda netral laporan rekening Jenius: nama penyedia dan judul laporan.
 * Struktur kolom dan varian ditentukan oleh masing-masing adapter varian.
 */
export function isJeniusAccountStatement(pages: Page[]): boolean {
  const text = allText(pages);
  return JENIUS_MARKER.test(text) && STATEMENT_TITLE.test(text);
}
