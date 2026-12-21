import {
  money,
  parseMoney,
  type Page,
  type Row,
  type Statement,
  type StatementPeriod,
  type Warning,
} from '../model';
import type { StatementAdapter } from './registry';

/**
 * Adapter for Gojek's English order-history export ("Transaction period",
 * Date/Service/Origin/Destination/Total paid). Address columns are never read
 * into output rows; only date, service, order ID, payment method, time, and
 * total are extracted.
 */

const PERIOD_MARKER = /Transaction\s+period\s*:/i;
const GOJEK_ECOSYSTEM = /\b(?:Gojek|GoPay|GoFood|GoRide|GoCar|GoSend|GoCorp)\b/i;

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

interface HistoryAnchors {
  dateX: number;
  transactionX: number;
  serviceX: number;
  paymentX: number;
  totalX: number;
}

interface OrderDraft {
  date: string;
  time?: string;
  service?: string;
  descriptionParts: string[];
  paymentMethodParts: string[];
  externalId: string;
  amount?: ReturnType<typeof money>;
  page: number;
}

type Warn = (
  code: 'invalid-date' | 'missing-amount' | 'invalid-amount',
  message: string,
  page?: number,
) => void;

function allText(pages: Page[]): string {
  return pages.map((page) => page.lines.map((line) => line.text).join('\n')).join('\n');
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

function parsePeriod(text: string): StatementPeriod | undefined {
  const match =
    /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*[-–]\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i.exec(text);
  if (!match) return undefined;
  const startMonth = monthNumber(match[2] ?? '');
  const endMonth = monthNumber(match[5] ?? '');
  const startYear = Number(match[3]);
  const endYear = Number(match[6]);
  if (startMonth === null || endMonth === null) return undefined;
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
  return { months, raw: match[0] };
}

function findHeaderAnchors(pages: Page[]): HistoryAnchors | null {
  let dateX: number | undefined;
  let transactionX: number | undefined;
  let serviceX: number | undefined;
  let paymentX: number | undefined;
  let totalX: number | undefined;

  for (const page of pages.slice(0, 2)) {
    for (const line of page.lines.slice(0, 45)) {
      for (const run of line.runs) {
        const label = run.text.trim().toLowerCase();
        if (label === 'date' && dateX === undefined) dateX = run.x;
        else if (label === 'transaction' && transactionX === undefined) transactionX = run.x;
        else if (label === 'service' && serviceX === undefined) serviceX = run.x;
        else if (label === 'payment' && paymentX === undefined) paymentX = run.x;
        else if ((label === 'total paid' || label === 'total') && totalX === undefined) {
          totalX = run.x;
        }
      }
    }
  }

  if (
    dateX === undefined ||
    transactionX === undefined ||
    serviceX === undefined ||
    paymentX === undefined ||
    totalX === undefined
  ) {
    return null;
  }
  return { dateX, transactionX, serviceX, paymentX, totalX };
}

function isNear(value: number, anchor: number, tolerance = 8): boolean {
  return Math.abs(value - anchor) <= tolerance;
}

function parseHistoryDate(token: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(token.trim());
  if (!match) return null;
  return buildDate(Number(match[3]), Number(match[2]), Number(match[1]));
}

function parseTotalPaid(token: string): ReturnType<typeof money> | null {
  const cleaned = token.trim().replace(/^Rp\.?\s*/i, '');
  const parsed = parseMoney(cleaned, 'IDR');
  if (!parsed) return null;
  return money(-Math.abs(parsed.minor), parsed.currency);
}

function isOrderIdFragment(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 40) return false;
  if (!/^[A-Za-z0-9-]+$/.test(trimmed)) return false;
  return /[0-9]/.test(trimmed) || trimmed.endsWith('-');
}

function normalizePaymentMethod(parts: string[]): string | undefined {
  const value = parts.join(' ').replace(/\s+/g, ' ').trim();
  return value || undefined;
}

/**
 * Recognises the English Gojek order-history export from its transaction
 * period marker, Date/Service/Origin/Destination/Total paid header, and Gojek
 * ecosystem service names. The Gojek logo itself is an image, not text.
 */
export function isGojekHistoryStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (!PERIOD_MARKER.test(text) || !GOJEK_ECOSYSTEM.test(text)) return false;
  const hasHeader = pages.some((page) =>
    page.lines.some((line) => {
      const upper = line.text.toUpperCase();
      return (
        upper.includes('DATE') &&
        upper.includes('SERVICE') &&
        upper.includes('ORIGIN') &&
        upper.includes('DESTINATION') &&
        upper.includes('TOTAL PAID')
      );
    }),
  );
  if (!hasHeader) return false;
  return findHeaderAnchors(pages) !== null;
}

/** Parses the English Gojek order-history export as a separate estimate statement. */
export function parseGojekHistory(pages: Page[]): Statement[] {
  if (!isGojekHistoryStatement(pages)) return [];

  const anchors = findHeaderAnchors(pages);
  if (!anchors) return [];

  const period = parsePeriod(allText(pages));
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

  const finalize = (draft: OrderDraft): void => {
    if (!draft.amount) {
      warn(
        'missing-amount',
        `Pesanan pada halaman ${draft.page} tidak memiliki total yang dapat dibaca; pesanan dilewati.`,
        draft.page,
      );
      return;
    }
    const paymentMethod = normalizePaymentMethod(draft.paymentMethodParts);
    const continuation = draft.descriptionParts.join(' ').replace(/\s+/g, ' ').trim();
    const description = continuation || draft.service || 'Pesanan Gojek';
    rows.push({
      date: draft.date,
      ...(draft.time ? { time: draft.time } : {}),
      description,
      kind: 'debit',
      entryType: 'payment',
      ...(draft.service ? { service: draft.service } : {}),
      ...(paymentMethod ? { paymentMethod } : {}),
      ...(draft.externalId ? { externalId: draft.externalId } : {}),
      amount: draft.amount,
      pages: [draft.page],
    });
  };

  for (const page of pages) {
    let current: OrderDraft | null = null;

    for (const line of page.lines) {
      const dateRun = line.runs.find(
        (run) => isNear(run.x, anchors.dateX, 10) && parseHistoryDate(run.text) !== null,
      );
      if (dateRun) {
        if (current) finalize(current);
        const date = parseHistoryDate(dateRun.text);
        if (!date) continue;

        const totalRun = [...line.runs]
          .reverse()
          .find(
            (run) => run.x >= anchors.totalX - 12 && /^Rp\.?\s?\d[\d.,]*$/i.test(run.text.trim()),
          );
        const parsedTotal = totalRun ? parseTotalPaid(totalRun.text) : null;
        const transactionRun = line.runs.find((run) => isNear(run.x, anchors.transactionX, 10));
        const serviceRun = line.runs.find((run) => isNear(run.x, anchors.serviceX, 12));
        const paymentRun = line.runs.find((run) => isNear(run.x, anchors.paymentX, 12));

        current = {
          date,
          descriptionParts: [],
          paymentMethodParts: [],
          externalId:
            transactionRun && isOrderIdFragment(transactionRun.text)
              ? transactionRun.text.replace(/\s+/g, '')
              : '',
          page: page.number,
          ...(serviceRun ? { service: serviceRun.text.trim() } : {}),
          ...(paymentRun ? { paymentMethodParts: [paymentRun.text.trim()] } : {}),
          ...(parsedTotal ? { amount: parsedTotal } : {}),
        };
        continue;
      }

      if (!current) continue;

      const timeRun = line.runs.find(
        (run) =>
          isNear(run.x, anchors.dateX, 10) &&
          /^\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)$/i.test(run.text.trim()),
      );
      if (timeRun && !current.time) current.time = timeRun.text.trim();

      for (const run of line.runs) {
        const token = run.text.trim();
        if (!token || run === timeRun) continue;
        if (isNear(run.x, anchors.transactionX, 10)) {
          if (isOrderIdFragment(token)) {
            current.externalId += token.replace(/\s+/g, '');
          }
        } else if (isNear(run.x, anchors.serviceX, 12)) {
          current.descriptionParts.push(token);
        } else if (isNear(run.x, anchors.paymentX, 12)) {
          current.paymentMethodParts.push(token);
        }
        // Origin/destination columns (addresses included) are intentionally ignored.
      }
    }

    if (current) finalize(current);
  }

  return [
    {
      provider: 'Gojek',
      variant: 'riwayat-pesanan',
      currency: 'IDR',
      kind: 'estimate',
      ...(period ? { period } : {}),
      rows,
      warnings,
    },
  ];
}

export const gojekHistoryAdapter: StatementAdapter = {
  id: 'gojek-riwayat-pesanan-ekspor',
  label: 'Gojek',
  matches: isGojekHistoryStatement,
  detectVariant: () => ({ status: 'variant', variant: 'riwayat-pesanan' }),
  parse: parseGojekHistory,
};
