import {
  money,
  parseMoney,
  type CurrencyCode,
  type Money,
  type MutationEntryType,
  type Page,
  type Row,
  type Statement,
  type StatementPeriod,
  type StatementTotals,
  type TextLine,
  type Warning,
  type WarningCode,
} from '../model';
import type { StatementAdapter } from './registry';

/**
 * Adapter for the SeaBank "REKENING KORAN" layout. Its table uses
 * Tanggal/Transaksi/Keluar/Masuk/Saldo Akhir columns with nominal without
 * decimals and dates written as "DD MON" (the year comes from the period).
 */

const BANK_MARKER = /\bSEABANK\b/i;
const TITLE_MARKER = /\bREKENING\s+KORAN\b/i;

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

const ENTRY_RULES: { type: MutationEntryType; pattern: RegExp }[] = [
  { type: 'tax', pattern: /\b(PAJAK|PPh|PPN|TAX)\b/i },
  { type: 'interest', pattern: /\b(BUNGA|INTEREST|JASA\s+GIRO)\b/i },
  { type: 'topup', pattern: /\b(TOP\s*UP|TOPUP|ISI\s+SALDO|SETORAN)\b/i },
  { type: 'transfer', pattern: /\b(TRANSFER|TRSF|TRF|BI-?FAST|RTGS|SKN)\b/i },
  { type: 'fee', pattern: /\b(BIAYA|ADMIN|FEE)\b/i },
  {
    type: 'payment',
    pattern: /\b(PEMBAYARAN|PEMBELIAN|BAYAR|TAGIHAN|BELANJA|PURCHASE|PAYMENT|QRIS)\b/i,
  },
];

interface DetailColumns {
  dateX: number;
  descriptionX: number;
  keluarX: number;
  keluarRight: number;
  masukRight: number;
  saldoRight: number;
  currency: CurrencyCode;
}

interface PeriodRange {
  period: StatementPeriod;
  start: { year: number; month: number; day: number };
  end: { year: number; month: number; day: number };
}

interface SummaryValues {
  opening?: Money;
  debit?: Money;
  credit?: Money;
  closing?: Money;
}

type Warn = (code: WarningCode, message: string, page?: number) => void;

function allText(pages: Page[]): string {
  return pages.map((page) => page.lines.map((line) => line.text).join('\n')).join('\n');
}

function normalizeLabel(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .replace(/[:.]+$/g, '')
    .replace(/\s+/g, ' ');
}

function monthNumber(name: string): number | null {
  return MONTH_NUMBERS[name.toUpperCase()] ?? null;
}

function buildDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (monthDays === undefined || day > monthDays) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function toIso(parts: { year: number; month: number; day: number }): string {
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function parsePeriod(text: string): PeriodRange | null {
  const match =
    /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*(?:sampai|hingga|s\.?\s*d\.?|-)\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i.exec(
      text,
    );
  if (!match) return null;
  const startMonth = monthNumber(match[2] ?? '');
  const endMonth = monthNumber(match[5] ?? '');
  const startDay = Number(match[1]);
  const endDay = Number(match[4]);
  const startYear = Number(match[3]);
  const endYear = Number(match[6]);
  if (startMonth === null || endMonth === null) return null;
  const start = { year: startYear, month: startMonth, day: startDay };
  const end = { year: endYear, month: endMonth, day: endDay };
  const startIso = buildDate(startYear, startMonth, startDay);
  const endIso = buildDate(endYear, endMonth, endDay);
  if (!startIso || !endIso || endIso < startIso) return null;

  const months: string[] = [];
  let year = startYear;
  let month = startMonth;
  for (let guard = 0; guard < 60; guard += 1) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    if (year === endYear && month === endMonth) break;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return {
    period: { months, raw: match[0], startDate: startIso, endDate: endIso },
    start,
    end,
  };
}

function resolveShortDate(day: number, month: number, range: PeriodRange | null): string | null {
  if (!range) return null;
  const startIso = toIso(range.start);
  const endIso = toIso(range.end);
  for (let year = range.start.year; year <= range.end.year; year += 1) {
    const iso = buildDate(year, month, day);
    if (iso && iso >= startIso && iso <= endIso) return iso;
  }
  return null;
}

function edgeAfterCurrency(runs: TextLine['runs'], index: number): number {
  const run = runs[index];
  if (!run) return 0;
  let edge = run.x + run.width;
  for (let nextIndex = index + 1; nextIndex < runs.length; nextIndex += 1) {
    const next = runs[nextIndex];
    if (!next) continue;
    const text = next.text.trim();
    if (text.startsWith('(') && next.x - edge <= 10) {
      edge = next.x + next.width;
      continue;
    }
    break;
  }
  return edge;
}

function detailColumns(line: TextLine): DetailColumns | null {
  const runs = line.runs;
  const labels = runs.map((run) => normalizeLabel(run.text));
  const dateIndex = labels.findIndex((label) => label === 'TANGGAL');
  const keluarIndex = labels.findIndex(
    (label) => label === 'KELUAR' || label.startsWith('KELUAR '),
  );
  const masukIndex = labels.findIndex((label) => label === 'MASUK' || label.startsWith('MASUK '));
  const saldoIndex = labels.findIndex(
    (label) => label === 'SALDO' || label.startsWith('SALDO AKHIR'),
  );
  if (dateIndex < 0 || keluarIndex < 0 || masukIndex < 0 || saldoIndex < 0) return null;

  const dateRun = runs[dateIndex];
  const keluarRun = runs[keluarIndex];
  if (!dateRun || !keluarRun) return null;

  const descriptionIndex = labels.findIndex(
    (label, index) => index > dateIndex && index < keluarIndex && label.includes('TRANSAKSI'),
  );
  const descriptionRun = runs[descriptionIndex >= 0 ? descriptionIndex : dateIndex];
  const currencyMatch = /\(([A-Z]{3})\)/.exec(line.text);
  return {
    dateX: dateRun.x,
    descriptionX: descriptionIndex >= 0 && descriptionRun ? descriptionRun.x : dateRun.x + 99,
    keluarX: keluarRun.x,
    keluarRight: edgeAfterCurrency(runs, keluarIndex),
    masukRight: edgeAfterCurrency(runs, masukIndex),
    saldoRight: edgeAfterCurrency(runs, saldoIndex),
    currency: (currencyMatch?.[1] ?? 'IDR').toUpperCase(),
  };
}

function isSummaryHeader(line: TextLine): boolean {
  const upper = line.text.toUpperCase();
  return (
    upper.includes('SALDO AWAL') &&
    upper.includes('TRANSAKSI KELUAR') &&
    upper.includes('TRANSAKSI MASUK') &&
    upper.includes('SALDO AKHIR')
  );
}

function looksLikeAmount(text: string): boolean {
  return /^[-+(]?\d[\d.,]*\)?-?$/.test(text.trim());
}

function classifyEntry(description: string): MutationEntryType {
  for (const rule of ENTRY_RULES) {
    if (rule.pattern.test(description)) return rule.type;
  }
  return 'other';
}

function isNear(value: number, anchor: number, tolerance = 18): boolean {
  return Math.abs(value - anchor) <= tolerance;
}

/**
 * Recognises the SeaBank "REKENING KORAN" statement by its bank marker, title,
 * and the Tanggal/Transaksi/Keluar/Masuk/Saldo Akhir table header.
 */
export function isSeaBankKoranStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (!BANK_MARKER.test(text) || !TITLE_MARKER.test(text)) return false;
  return pages.some((page) => page.lines.some((line) => detailColumns(line) !== null));
}

/** Parses SeaBank Rekening Koran rows, summary balances, and period. */
export function parseSeaBankKoran(pages: Page[]): Statement[] {
  if (!isSeaBankKoranStatement(pages)) return [];

  const text = allText(pages);
  const range = parsePeriod(text);
  const firstColumns =
    pages
      .flatMap((page) => page.lines)
      .map(detailColumns)
      .find((value) => value !== null) ?? null;
  const currency: CurrencyCode =
    range?.period.raw && /\(([A-Z]{3})\)/.test(text)
      ? (/\(([A-Z]{3})\)/.exec(text)?.[1]?.toUpperCase() ?? 'IDR')
      : (firstColumns?.currency ?? 'IDR');

  const warnings: Warning[] = [];
  const warn: Warn = (code, message, page) => {
    warnings.push({
      code,
      message,
      severity: 'warning',
      ...(page === undefined ? {} : { page }),
    });
  };

  const summary: SummaryValues = {};
  for (const page of pages) {
    const lines = page.lines;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!line || !isSummaryHeader(line)) continue;

      // The next row starting with TABUNGAN carries the four summary numbers.
      for (let nextIndex = index + 1; nextIndex < lines.length; nextIndex += 1) {
        const candidate = lines[nextIndex];
        if (!candidate) continue;
        if (line.y - candidate.y > 55) break;
        const firstRun = candidate.runs[0];
        if (!firstRun || !/^TABUNGAN\b/i.test(firstRun.text.trim())) continue;
        const amounts = candidate.runs
          .filter((run) => looksLikeAmount(run.text))
          .map((run) => parseMoney(run.text.trim(), currency))
          .filter((value): value is Money => value !== null);
        if (amounts.length < 4) continue;
        const [opening, debit, credit, closing] = amounts;
        if (opening) summary.opening = money(Math.abs(opening.minor), currency);
        if (debit) summary.debit = money(Math.abs(debit.minor), currency);
        if (credit) summary.credit = money(Math.abs(credit.minor), currency);
        if (closing) summary.closing = money(Math.abs(closing.minor), currency);
        break;
      }
    }
  }

  const rows: Row[] = [];
  for (const page of pages) {
    const columns = page.lines
      .map((line) => ({ line, columns: detailColumns(line) }))
      .find((entry) => entry.columns !== null)?.columns;
    if (!columns) continue;

    const dateRows = page.lines.filter((line) => {
      const firstRun = line.runs[0];
      if (!firstRun || !isNear(firstRun.x, columns.dateX, 14)) return false;
      return /^\d{1,2}\s+[A-Za-z]{3,9}$/.test(firstRun.text.trim());
    });

    for (const dateLine of dateRows) {
      const firstRun = dateLine.runs[0];
      const dateMatch = firstRun
        ? /^(\d{1,2})\s+([A-Za-z]{3,9})$/.exec(firstRun.text.trim())
        : null;
      if (!dateMatch) continue;
      const day = Number(dateMatch[1]);
      const month = monthNumber(dateMatch[2] ?? '');
      if (month === null) continue;

      if (!range) {
        warn(
          'period-missing',
          `Tahun untuk tanggal "${dateMatch[0]}" pada halaman ${page.number} tidak dapat ditentukan (periode tidak ditemukan); baris dilewati tanpa menebak.`,
          page.number,
        );
        continue;
      }
      const date = resolveShortDate(day, month, range);
      if (!date) {
        warn(
          'invalid-date',
          `Tanggal "${dateMatch[0]}" pada halaman ${page.number} berada di luar periode laporan; baris dilewati.`,
          page.number,
        );
        continue;
      }

      let keluar: Money | undefined;
      let masuk: Money | undefined;
      let saldo: Money | undefined;
      for (const run of dateLine.runs) {
        if (run === firstRun) continue;
        const token = run.text.trim();
        if (!looksLikeAmount(token)) continue;
        const parsed = parseMoney(token, currency);
        if (!parsed) continue;
        const rightEdge = run.x + run.width;
        if (isNear(rightEdge, columns.keluarRight))
          keluar = money(Math.abs(parsed.minor), currency);
        else if (isNear(rightEdge, columns.masukRight))
          masuk = money(Math.abs(parsed.minor), currency);
        else if (isNear(rightEdge, columns.saldoRight))
          saldo = money(Math.abs(parsed.minor), currency);
      }

      const amount = keluar
        ? money(-Math.abs(keluar.minor), currency)
        : masuk
          ? money(Math.abs(masuk.minor), currency)
          : undefined;
      if (!amount) {
        warn(
          'missing-amount',
          `Transaksi pada halaman ${page.number} tanggal ${dateMatch[0]} tidak memiliki nominal keluar/masuk yang dapat dibaca; baris dilewati.`,
          page.number,
        );
        continue;
      }

      const parts: string[] = [];
      const nearby = page.lines
        .filter((line) => line !== dateLine && Math.abs(line.y - dateLine.y) <= 20)
        .sort((a, b) => b.y - a.y || (a.runs[0]?.x ?? 0) - (b.runs[0]?.x ?? 0));
      for (const line of nearby) {
        if (detailColumns(line) || isSummaryHeader(line)) continue;
        for (const run of line.runs) {
          const token = run.text.trim();
          if (!token) continue;
          if (run.x < columns.descriptionX - 12 || run.x >= columns.keluarX - 6) continue;
          parts.push(token);
        }
      }
      const description = parts.join(' ').replace(/\s+/g, ' ').trim();

      rows.push({
        date,
        description: description || 'Transaksi SeaBank',
        kind: amount.minor < 0 ? 'debit' : 'credit',
        entryType: classifyEntry(description),
        amount,
        ...(saldo ? { balance: saldo } : {}),
        pages: [page.number],
      });
    }
  }

  const totals: StatementTotals = {};
  if (summary.debit) totals.debit = summary.debit;
  if (summary.credit) totals.credit = summary.credit;

  return [
    {
      provider: 'SeaBank',
      variant: 'rekening-koran',
      currency,
      account: 'Tabungan',
      ...(range ? { period: range.period } : {}),
      ...(summary.opening ? { openingBalance: summary.opening } : {}),
      ...(summary.closing ? { closingBalance: summary.closing } : {}),
      ...(totals.debit || totals.credit ? { totals } : {}),
      rows,
      warnings,
    },
  ];
}

export const seaBankKoranAdapter: StatementAdapter = {
  id: 'seabank-rekening-koran',
  label: 'SeaBank',
  matches: isSeaBankKoranStatement,
  detectVariant: () => ({ status: 'variant', variant: 'rekening-koran' }),
  parse: parseSeaBankKoran,
};
