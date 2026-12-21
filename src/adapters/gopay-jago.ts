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
  type TextLine,
  type Warning,
  type WarningCode,
} from '../model';
import type { StatementAdapter } from './registry';

/**
 * Adapter for GoPay's "E-statement" from Tabungan by Jago. Rows are arranged
 * as Tanggal/Transaksi/ID transaksi/Metode pembayaran/Jumlah, with time, extra
 * description, and wrapped transaction ID placed on the line below.
 */

const PERIOD_MARKER = /Periode\s+transaksi\s*:/i;
const ESTATEMENT_MARKER = /\bE-STATEMENT\b/i;
const PROVIDER_MARKER = /\b(?:GOPAY|JAGO)\b/i;
const REQUIRED_LABELS = ['TANGGAL', 'TRANSAKSI', 'ID TRANSAKSI', 'METODE PEMBAYARAN', 'JUMLAH'];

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
  { type: 'tax', pattern: /\b(PAJAK|TAX|PPh|PPN)\b/i },
  { type: 'interest', pattern: /\b(BUNGA|INTEREST|JASA)\b/i },
  { type: 'topup', pattern: /\b(TOP\s*UP|TOPUP|ISI\s+SALDO|SETORAN)\b/i },
  { type: 'transfer', pattern: /\b(TRANSFER|TRF|BI-?FAST|KIRIM|TERIMA)\b/i },
  { type: 'payment', pattern: /\b(PEMBAYARAN|PEMBELIAN|BAYAR|BELANJA|QRIS|PURCHASE|PAYMENT)\b/i },
  { type: 'other', pattern: /\b(KEDALUWARSA|EXPIRED|KOREKSI)\b/i },
];

interface JagoAnchors {
  dateX: number;
  descriptionX: number;
  idX: number;
  methodX: number;
}

interface MonthYear {
  year: number;
  month: number;
}

interface JagoDraft {
  date: string;
  time?: string;
  descriptionParts: string[];
  id: string;
  methodParts: string[];
  amount: Money;
  negative: boolean;
  page: number;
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

function headerAnchors(line: TextLine): JagoAnchors | null {
  const labels = line.runs.map((run) => normalizeLabel(run.text));
  const positions = new Map<string, number>();
  for (const label of REQUIRED_LABELS) {
    const index = labels.indexOf(label);
    const run = index >= 0 ? line.runs[index] : undefined;
    if (!run) return null;
    positions.set(label, run.x);
  }
  const dateX = positions.get('TANGGAL');
  const descriptionX = positions.get('TRANSAKSI');
  const idX = positions.get('ID TRANSAKSI');
  const methodX = positions.get('METODE PEMBAYARAN');
  if (
    dateX === undefined ||
    descriptionX === undefined ||
    idX === undefined ||
    methodX === undefined
  ) {
    return null;
  }
  return { dateX, descriptionX, idX, methodX };
}

function parseYear(token: string): number | null {
  let year = Number(token);
  if (token.length === 2) year += 2000;
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  return year;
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

function monthNumber(name: string): number | null {
  return MONTH_NUMBERS[name.toUpperCase()] ?? null;
}

function parsePeriod(raw: string): StatementPeriod | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  let start: MonthYear | undefined;
  let end: MonthYear | undefined;
  let startDate: string | undefined;
  let endDate: string | undefined;

  const numeric =
    /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\s*(?:-|s\.?d\.?|sampai|hingga)\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i.exec(
      text,
    );
  if (numeric) {
    const startYear = parseYear(numeric[3] ?? '');
    const endYear = parseYear(numeric[6] ?? '');
    if (startYear !== null && endYear !== null) {
      startDate = buildDate(startYear, Number(numeric[2]), Number(numeric[1])) ?? undefined;
      endDate = buildDate(endYear, Number(numeric[5]), Number(numeric[4])) ?? undefined;
      start = { year: startYear, month: Number(numeric[2]) };
      end = { year: endYear, month: Number(numeric[5]) };
    }
  } else {
    const named =
      /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*(?:-|s\.?d\.?|sampai|hingga)\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i.exec(
        text,
      );
    if (named) {
      const startYear = parseYear(named[3] ?? '');
      const endYear = parseYear(named[6] ?? '');
      const startMonth = monthNumber(named[2] ?? '');
      const endMonth = monthNumber(named[5] ?? '');
      if (startYear !== null && endYear !== null && startMonth !== null && endMonth !== null) {
        startDate = buildDate(startYear, startMonth, Number(named[1])) ?? undefined;
        endDate = buildDate(endYear, endMonth, Number(named[4])) ?? undefined;
        start = { year: startYear, month: startMonth };
        end = { year: endYear, month: endMonth };
      }
    }
  }

  if (!start || !end) return undefined;
  if (start.month < 1 || start.month > 12 || end.month < 1 || end.month > 12) return undefined;
  const from = start.year * 12 + (start.month - 1);
  const to = end.year * 12 + (end.month - 1);
  if (to < from || to - from > 24) return undefined;
  const months: string[] = [];
  for (let key = from; key <= to; key += 1) {
    months.push(`${Math.floor(key / 12)}-${String((key % 12) + 1).padStart(2, '0')}`);
  }
  return {
    months,
    raw: text,
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
  };
}

function parseJagoDate(token: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(token.trim());
  if (!match) return null;
  const year = parseYear(match[3] ?? '');
  if (year === null) return null;
  return buildDate(year, Number(match[2]), Number(match[1]));
}

function parseJagoAmount(token: string): { amount: Money; negative: boolean } | null {
  const trimmed = token.trim();
  const negative = trimmed.startsWith('-');
  const withoutSign = trimmed
    .replace(/^[+-]/, '')
    .replace(/^Rp\.?/i, '')
    .trim();
  const parsed = parseMoney(withoutSign, 'IDR');
  if (!parsed) return null;
  const minor = Math.abs(parsed.minor);
  return { amount: money(minor, parsed.currency), negative };
}

function classifyEntry(description: string, kind: 'debit' | 'credit'): MutationEntryType {
  for (const rule of ENTRY_RULES) {
    if (rule.pattern.test(description)) return rule.type;
  }
  return kind === 'debit' ? 'payment' : 'other';
}

function isNear(value: number, anchor: number, tolerance = 8): boolean {
  return Math.abs(value - anchor) <= tolerance;
}

function isIdFragment(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 80) return false;
  return /^[A-Za-z0-9-]+$/.test(trimmed);
}

/**
 * Recognises GoPay Tabungan by Jago E-statement from the E-statement header,
 * transaction period, and the GoPay-specific five-column table header.
 */
export function isGoPayJagoStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (!ESTATEMENT_MARKER.test(text) || !PERIOD_MARKER.test(text) || !PROVIDER_MARKER.test(text)) {
    return false;
  }
  return pages.some((page) => page.lines.some((line) => headerAnchors(line) !== null));
}

/** Parses GoPay Tabungan by Jago rows, wrapped transaction IDs, and period. */
export function parseGoPayJago(pages: Page[]): Statement[] {
  if (!isGoPayJagoStatement(pages)) return [];

  const text = allText(pages);
  const periodMatch = /Periode\s+transaksi\s*:\s*([^\n]+)/i.exec(text);
  const period = periodMatch ? parsePeriod(periodMatch[1] ?? '') : undefined;
  const currency: CurrencyCode = 'IDR';

  const warnings: Warning[] = [];
  const warn: Warn = (code, message, page) => {
    warnings.push({
      code,
      message,
      severity: 'warning',
      ...(page === undefined ? {} : { page }),
    });
  };
  const rows: Row[] = [];

  const finalize = (draft: JagoDraft): void => {
    const description = draft.descriptionParts.join(' ').replace(/\s+/g, ' ').trim();
    const signedMinor = draft.negative
      ? -Math.abs(draft.amount.minor)
      : Math.abs(draft.amount.minor);
    const amount = money(signedMinor, currency);
    const kind = signedMinor < 0 ? 'debit' : 'credit';
    const paymentMethod = draft.methodParts.join(' ').replace(/\s+/g, ' ').trim();
    const externalId = draft.id.replace(/\s+/g, '');
    rows.push({
      date: draft.date,
      ...(draft.time ? { time: draft.time } : {}),
      description: description || 'Transaksi GoPay',
      kind,
      entryType: classifyEntry(description, kind),
      ...(paymentMethod ? { paymentMethod } : {}),
      ...(externalId ? { externalId } : {}),
      amount,
      pages: [draft.page],
    });
  };

  for (const page of pages) {
    const anchors = page.lines.map((line) => headerAnchors(line)).find((value) => value !== null);
    if (!anchors) continue;

    let current: JagoDraft | null = null;
    let currentLineY: number | undefined;

    for (const line of page.lines) {
      if (headerAnchors(line)) {
        if (current) finalize(current);
        current = null;
        currentLineY = undefined;
        continue;
      }

      const dateRun = line.runs.find(
        (run) => isNear(run.x, anchors.dateX) && parseJagoDate(run.text) !== null,
      );
      if (dateRun) {
        const date = parseJagoDate(dateRun.text);
        if (!date) continue;
        const amountRun = [...line.runs]
          .reverse()
          .find((run) => /^[+-]?(?:Rp\.?\s?)?\d[\d.,]*$/i.test(run.text.trim()));
        const parsedAmount = amountRun ? parseJagoAmount(amountRun.text) : null;
        if (!amountRun || !parsedAmount) {
          if (current) finalize(current);
          current = null;
          currentLineY = undefined;
          warn(
            'missing-amount',
            `Transaksi pada halaman ${page.number} tanggal ${dateRun.text.trim()} tidak memiliki nominal yang dapat dibaca; baris dilewati.`,
            page.number,
          );
          continue;
        }
        if (current) finalize(current);
        current = {
          date,
          descriptionParts: [],
          id: '',
          methodParts: [],
          amount: parsedAmount.amount,
          negative: parsedAmount.negative,
          page: page.number,
        };
        currentLineY = line.y;

        for (const run of line.runs) {
          if (run === dateRun || run === amountRun) continue;
          const token = run.text.trim();
          if (!token) continue;
          if (run.x < anchors.idX - 8) {
            if (run.x >= anchors.descriptionX - 8) current.descriptionParts.push(token);
          } else if (run.x < anchors.methodX - 8) {
            if (isIdFragment(token)) current.id += token.replace(/\s+/g, '');
          } else {
            current.methodParts.push(token);
          }
        }
        continue;
      }

      if (!current) continue;
      if (currentLineY !== undefined && currentLineY - line.y > 18) {
        finalize(current);
        current = null;
        currentLineY = undefined;
        continue;
      }

      for (const run of line.runs) {
        const token = run.text.trim();
        if (!token) continue;
        if (isNear(run.x, anchors.dateX) && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(token)) {
          if (!current.time) current.time = token;
        } else if (run.x >= anchors.descriptionX - 8 && run.x < anchors.idX - 8) {
          current.descriptionParts.push(token);
        } else if (run.x >= anchors.idX - 8 && run.x < anchors.methodX - 8) {
          if (isIdFragment(token)) current.id += token.replace(/\s+/g, '');
        } else if (run.x >= anchors.methodX - 8) {
          current.methodParts.push(token);
        }
      }
    }

    if (current) finalize(current);
  }

  return [
    {
      provider: 'GoPay',
      variant: 'tabungan-jago',
      currency,
      account: 'GoPay Tabungan by Jago',
      ...(period ? { period } : {}),
      rows,
      warnings,
    },
  ];
}

export const goPayJagoAdapter: StatementAdapter = {
  id: 'gopay-tabungan-jago',
  label: 'GoPay',
  matches: isGoPayJagoStatement,
  detectVariant: () => ({ status: 'variant', variant: 'tabungan-jago' }),
  parse: parseGoPayJago,
};
