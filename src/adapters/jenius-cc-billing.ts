import {
  money,
  parseMoney,
  type BillingInfo,
  type CurrencyCode,
  type Money,
  type MutationEntryType,
  type MutationKind,
  type Page,
  type Row,
  type Statement,
  type TextLine,
  type Warning,
  type WarningCode,
} from '../model';
import type { StatementAdapter } from './registry';

/**
 * Adapter for Jenius's newer "BILLING STATEMENT" credit-card layout. It uses
 * TANGGAL TRANSAKSI / TANGGAL PEMBUKUAN / DESKRIPSI / JUMLAH columns, dates
 * such as "27 Des 2025", and a "CR" suffix for repayments.
 */

const BILLING_MARKER = /\bBILLING STATEMENT\b/i;
const JENIUS_MARKER = /\bJENIUS\b/i;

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

const REPAYMENT_WITHOUT_PURCHASES_MESSAGE =
  'Pelunasan tercatat tanpa rincian pembelian di berkas ini. Rincian pembelian tidak bisa ditampilkan.';

interface CardAnchors {
  transactionDateX: number;
  postedDateX: number;
  descriptionX: number;
  amountEdge: number;
}

interface CardDraft {
  date: string;
  postedDate?: string;
  description: string;
  amount: Money;
  kind: MutationKind;
  originalAmount?: Money;
  exchangeRate?: Money;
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

function parseNamedDate(text: string): string | null {
  const match = /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/.exec(text);
  if (!match) return null;
  const month = monthNumber(match[2] ?? '');
  if (month === null) return null;
  return buildDate(Number(match[3]), month, Number(match[1]));
}

function isNear(value: number, anchor: number, tolerance = 10): boolean {
  return Math.abs(value - anchor) <= tolerance;
}

function headerAnchors(line: TextLine): CardAnchors | null {
  const labels = line.runs.map((run) => normalizeLabel(run.text));
  const txnIndex = labels.findIndex((label) => label === 'TANGGAL TRANSAKSI');
  const postedIndex = labels.findIndex((label) => label === 'TANGGAL PEMBUKUAN');
  const descIndex = labels.findIndex((label) => label === 'DESKRIPSI');
  const amountIndex = labels.findIndex((label) => label === 'JUMLAH');
  if (txnIndex < 0 || postedIndex < 0 || descIndex < 0 || amountIndex < 0) return null;
  const txnRun = line.runs[txnIndex];
  const postedRun = line.runs[postedIndex];
  const descRun = line.runs[descIndex];
  const amountRun = line.runs[amountIndex];
  if (!txnRun || !postedRun || !descRun || !amountRun) return null;
  return {
    transactionDateX: txnRun.x,
    postedDateX: postedRun.x,
    descriptionX: descRun.x,
    amountEdge: amountRun.x + amountRun.width,
  };
}

function findDateAfterLabel(lines: TextLine[], label: RegExp): string | undefined {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;
    const match = label.exec(line.text);
    if (!match) continue;
    const sameLineTail = line.text.slice(match.index + match[0].length);
    const sameLineDate = parseNamedDate(sameLineTail);
    if (sameLineDate) return sameLineDate;
    for (let next = index + 1; next < lines.length; next += 1) {
      const candidate = lines[next];
      if (!candidate) continue;
      if (line.y - candidate.y > 35) break;
      const date = parseNamedDate(candidate.text);
      if (date) return date;
    }
    return undefined;
  }
  return undefined;
}

function summaryAmount(line: TextLine): Money | null {
  const match = /[-+]?\(?\d[\d.,]*\)?-?/.exec(line.text);
  if (!match) return null;
  return parseMoney(match[0], 'IDR');
}

function classifyEntry(description: string, kind: MutationKind): MutationEntryType {
  if (kind === 'credit') return 'repayment';
  if (/\b(BUNGA|INTEREST)\b/i.test(description)) return 'interest';
  if (
    /\b(BIAYA|DENDA|ADMINISTRASI|ADMIN|FEE|PAJAK|TAX|MATERAI|STAMP\s+DUTY)\b/i.test(description)
  ) {
    return 'fee';
  }
  return 'purchase';
}

function parseForeignAmount(
  text: string,
  statementCurrency: CurrencyCode,
): { originalAmount: Money; exchangeRate?: Money } | null {
  const exchange = /^\(\s*([A-Z]{3})\s+([\d.,]+)\s*=\s*(?:IDR|[A-Z]{3})\s+([\d.,]+)\s*\)$/i.exec(
    text.trim(),
  );
  if (exchange) {
    const foreign = (exchange[1] ?? '').toUpperCase();
    const original = parseMoney(exchange[2] ?? '', foreign);
    const rate = parseMoney(exchange[3] ?? '', statementCurrency);
    if (!original) return null;
    return {
      originalAmount: original,
      ...(rate ? { exchangeRate: money(Math.abs(rate.minor), statementCurrency) } : {}),
    };
  }
  const simple = /\(\s*([A-Z]{3})\s+([\d.,]+)\s*\)/i.exec(text);
  if (!simple) return null;
  const foreign = (simple[1] ?? '').toUpperCase();
  const original = parseMoney(simple[2] ?? '', foreign);
  return original ? { originalAmount: original } : null;
}

/**
 * Recognises Jenius's newer BILLING STATEMENT credit-card format by its title,
 * Jenius marker, and Tanggal Transaksi/Tanggal Pembukuan/Deskripsi/Jumlah table.
 */
export function isJeniusCardBillingStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (!BILLING_MARKER.test(text) || !JENIUS_MARKER.test(text)) return false;
  return pages.some((page) => page.lines.some((line) => headerAnchors(line) !== null));
}

/** Parses the newer Jenius credit-card billing statement. */
export function parseJeniusCardBilling(pages: Page[]): Statement[] {
  if (!isJeniusCardBillingStatement(pages)) return [];

  const text = allText(pages);
  let firstHeader: { pageIndex: number; lineIndex: number; anchors: CardAnchors } | null = null;
  for (let pageIndex = 0; pageIndex < pages.length && !firstHeader; pageIndex += 1) {
    const page = pages[pageIndex];
    if (!page) continue;
    for (let lineIndex = 0; lineIndex < page.lines.length; lineIndex += 1) {
      const line = page.lines[lineIndex];
      if (!line) continue;
      const anchors = headerAnchors(line);
      if (anchors) {
        firstHeader = { pageIndex, lineIndex, anchors };
        break;
      }
    }
  }
  if (!firstHeader) return [];

  const metadataPages = pages.slice(0, firstHeader.pageIndex + 1).map((page, pageIndex) => ({
    ...page,
    lines:
      pageIndex === firstHeader.pageIndex ? page.lines.slice(0, firstHeader.lineIndex) : page.lines,
  }));
  const metadataText = metadataPages
    .flatMap((page) => page.lines.map((line) => line.text))
    .join('\n');
  const metadataLines = metadataPages.flatMap((page) => page.lines);

  const currencyMatch = /Mata\s+Uang\s*[:=]\s*([A-Z]{3})/i.exec(text);
  const currency: CurrencyCode = (currencyMatch?.[1] ?? 'IDR').toUpperCase();

  const statementDate = findDateAfterLabel(metadataLines, /Tanggal\s+Cetak\s+Tagihan/i);
  const dueDate = findDateAfterLabel(metadataLines, /Tanggal\s+Jatuh\s+Tempo/i);
  const cycleDay = statementDate ? Number(statementDate.slice(8, 10)) : NaN;
  const billing: BillingInfo = {
    ...(statementDate ? { statementDate } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(Number.isInteger(cycleDay) && cycleDay >= 1 && cycleDay <= 31
      ? { billingCycleDay: cycleDay }
      : {}),
  };

  const cardMask = /\*{2,}\s*(\d{4})\b/.exec(metadataText);
  const cardLast4 = cardMask?.[1];

  let opening: Money | undefined;
  let currentBilling: Money | undefined;
  let totalTagihan: Money | undefined;
  for (const line of metadataLines) {
    const trimmed = line.text.trim();
    if (!opening && /^Tagihan\s+Sebelumnya\b/i.test(trimmed)) {
      opening = summaryAmount(line) ?? undefined;
    } else if (!currentBilling && /^Tagihan\s+(?:Saat\s+Ini|Baru)\b/i.test(trimmed)) {
      currentBilling = summaryAmount(line) ?? undefined;
    } else if (!totalTagihan && /^Total\s+Tagihan\b/i.test(trimmed)) {
      totalTagihan = summaryAmount(line) ?? undefined;
    }
  }
  // "Total Tagihan" is the reconciled amount due; "Tagihan Saat Ini" can differ
  // by a small rounding component on the newer billing statement.
  const closing = totalTagihan ?? currentBilling;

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

  const finalize = (draft: CardDraft): void => {
    rows.push({
      date: draft.date,
      ...(draft.postedDate ? { postedDate: draft.postedDate } : {}),
      description: draft.description,
      kind: draft.kind,
      entryType: classifyEntry(draft.description, draft.kind),
      amount: draft.amount,
      ...(draft.originalAmount ? { originalAmount: draft.originalAmount } : {}),
      ...(draft.exchangeRate ? { exchangeRate: draft.exchangeRate } : {}),
      pages: [draft.page],
    });
  };

  for (const page of pages) {
    const headerLineIndex = page.lines.findIndex((line) => headerAnchors(line) !== null);
    if (headerLineIndex < 0) continue;
    const anchors = headerAnchors(page.lines[headerLineIndex]!);
    if (!anchors) continue;

    for (let index = headerLineIndex + 1; index < page.lines.length; index += 1) {
      const line = page.lines[index];
      if (!line) continue;
      if (headerAnchors(line)) continue;

      const firstDateRun = line.runs.find((run) => isNear(run.x, anchors.transactionDateX));
      const postedDateRun = line.runs.find((run) => isNear(run.x, anchors.postedDateX));
      const date = firstDateRun ? parseNamedDate(firstDateRun.text) : null;
      if (!date) continue;
      const postedDate = postedDateRun ? parseNamedDate(postedDateRun.text) : null;

      const amountText = line.runs
        .filter((run) => run.x >= anchors.amountEdge - 130 && run.x >= anchors.descriptionX + 80)
        .map((run) => run.text.trim())
        .join(' ')
        .trim();
      const amountMatch = /([+-]?\(?\d[\d.,]*\)?-?)\s*(CR|DR)?\b/i.exec(amountText);
      if (!amountMatch) {
        warn(
          'missing-amount',
          `Transaksi pada halaman ${page.number} tanggal ${firstDateRun?.text.trim() ?? date} tidak memiliki nominal yang dapat dibaca; baris dilewati.`,
          page.number,
        );
        continue;
      }
      const parsed = parseMoney(amountMatch[1] ?? '', currency);
      if (!parsed) {
        warn(
          'invalid-amount',
          `Nominal "${amountMatch[1] ?? ''}" pada halaman ${page.number} tidak dapat dibaca; baris dilewati.`,
          page.number,
        );
        continue;
      }
      const isCredit = /^CR$/i.test(amountMatch[2] ?? '');
      const signedMinor = isCredit ? Math.abs(parsed.minor) : -Math.abs(parsed.minor);
      const amount = money(signedMinor, currency);
      const kind: MutationKind = signedMinor < 0 ? 'debit' : 'credit';

      const descriptionParts: string[] = [];
      let originalAmount: Money | undefined;
      let exchangeRate: Money | undefined;
      const nearby = page.lines
        .filter((candidate) => Math.abs(candidate.y - line.y) <= 12)
        .sort((a, b) => b.y - a.y || (a.runs[0]?.x ?? 0) - (b.runs[0]?.x ?? 0));
      for (const nearbyLine of nearby) {
        const columnRuns = nearbyLine.runs.filter(
          (run) =>
            run.x >= anchors.descriptionX - 10 && run.x + run.width <= anchors.amountEdge - 50,
        );
        if (columnRuns.length === 0) continue;
        const textPart = columnRuns
          .sort((a, b) => a.x - b.x)
          .map((run) => run.text.trim())
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!textPart) continue;

        const foreign = parseForeignAmount(textPart, currency);
        if (foreign) {
          if (!originalAmount) originalAmount = foreign.originalAmount;
          if (!exchangeRate && foreign.exchangeRate) exchangeRate = foreign.exchangeRate;
          continue;
        }
        let cleaned = textPart;
        const inlineForeign = parseForeignAmount(cleaned, currency);
        if (inlineForeign) {
          if (!originalAmount) originalAmount = inlineForeign.originalAmount;
          if (!exchangeRate && inlineForeign.exchangeRate)
            exchangeRate = inlineForeign.exchangeRate;
          cleaned = cleaned.replace(/\s*\([^)]*\)\s*$/, '').trim();
        }
        if (cleaned && !descriptionParts.includes(cleaned)) descriptionParts.push(cleaned);
      }

      const description = descriptionParts.join(' ').replace(/\s+/g, ' ').trim();
      finalize({
        date,
        ...(postedDate ? { postedDate } : {}),
        description: description || 'Transaksi Kartu Kredit',
        amount,
        kind,
        ...(originalAmount ? { originalAmount } : {}),
        ...(exchangeRate ? { exchangeRate } : {}),
        page: page.number,
      });
    }
  }

  const hasRepayment = rows.some((row) => row.entryType === 'repayment');
  const hasPurchase = rows.some((row) => row.entryType === 'purchase');
  if (hasRepayment && !hasPurchase) {
    warn('repayment-without-purchases', REPAYMENT_WITHOUT_PURCHASES_MESSAGE);
  }

  return [
    {
      provider: 'Jenius',
      variant: 'tagihan-bulanan',
      currency,
      account: 'Kartu Kredit',
      ...(cardLast4 ? { cardLast4 } : {}),
      billing,
      ...(opening ? { openingBalance: opening } : {}),
      ...(closing ? { closingBalance: closing } : {}),
      rows,
      warnings,
    },
  ];
}

export const jeniusCardBillingAdapter: StatementAdapter = {
  id: 'jenius-kartu-kredit-billing-statement',
  label: 'Jenius',
  matches: isJeniusCardBillingStatement,
  detectVariant: () => ({ status: 'variant', variant: 'tagihan-bulanan' }),
  parse: parseJeniusCardBilling,
};
