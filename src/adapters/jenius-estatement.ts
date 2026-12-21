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
 * Adapter for Jenius's English E-STATEMENT layout. It groups transactions by
 * account heading (Active Balance IDR/USD, e-Card, Flexi Saver, Cash Cow) and
 * supports the DATE & TIME / DETAILS / NOTES / AMOUNT [/ ENDING BALANCE] table.
 */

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
  { type: 'tax', pattern: /\b(PAJAK|PPN|PPh|TAX)\b/i },
  { type: 'interest', pattern: /\b(BUNGA|INTEREST|JASA)\b/i },
  { type: 'repayment', pattern: /\b(PAYMENT\s+JENIUS\s+CREDIT\s+CARD|CREDIT\s+CARD\s+PAYMENT)\b/i },
  { type: 'fee', pattern: /\b(BIAYA|FEE|ADMIN|ADMINISTRASI)\b/i },
  { type: 'topup', pattern: /\b(TOP\s*UP|TOPUP|ADD\s+SAVINGS|SETORAN)\b/i },
  { type: 'transfer', pattern: /\b(TRANSFER|BI-?FAST|INCOMING|OUTGOING|KIRIM|TERIMA)\b/i },
];

interface AccountHeading {
  account: string;
  currency: CurrencyCode;
}

interface TableAnchors {
  detailsX: number;
  amountEdge: number;
  endingEdge?: number;
}

interface AccountSection {
  account: string;
  currency: CurrencyCode;
  opening?: Money;
  closing?: Money;
  rows: Row[];
  warnings: Warning[];
}

interface ActiveTable {
  section: AccountSection;
  anchors: TableAnchors;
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

function parseTitlePeriod(text: string): StatementPeriod | undefined {
  const match = /E-STATEMENT\s+([A-Za-z]+)\s+(\d{4})/i.exec(text);
  const month = match ? monthNumber(match[1] ?? '') : null;
  const year = match ? Number(match[2]) : NaN;
  if (month === null || !Number.isInteger(year)) return undefined;
  return {
    months: [`${year}-${String(month).padStart(2, '0')}`],
    raw: match?.[0]?.replace(/^E-STATEMENT\s+/i, '') ?? '',
  };
}

function accountHeading(line: TextLine): AccountHeading | null {
  const firstRun = line.runs[0];
  if (!firstRun || firstRun.x > 60) return null;
  const text = firstRun.text.trim();
  if (!text) return null;

  const active = /^Active Balance\s+([A-Z]{3})$/i.exec(text);
  if (active) {
    const currency = (active[1] ?? '').toUpperCase();
    return { account: `Active Balance ${currency}`, currency };
  }
  if (/^e-Card$/i.test(text)) return { account: 'e-Card', currency: 'IDR' };
  const flexi = /^FLEXI SAVER\s*-\s*(.+)$/i.exec(text);
  if (flexi) return { account: (flexi[1] ?? '').trim(), currency: 'IDR' };
  if (/^Flexi Saver$/i.test(text)) return { account: 'Flexi Saver', currency: 'IDR' };
  if (/^Cash Cow$/i.test(text)) return { account: 'Cash Cow', currency: 'IDR' };
  return null;
}

function tableAnchors(line: TextLine): TableAnchors | null {
  const upper = line.text.toUpperCase();
  if (
    !upper.includes('DATE & TIME') ||
    !upper.includes('DETAILS') ||
    !upper.includes('AMOUNT') ||
    upper.includes('PREVIOUS BALANCE')
  ) {
    return null;
  }
  let detailsX: number | undefined;
  let amountEdge: number | undefined;
  let endingEdge: number | undefined;
  for (const run of line.runs) {
    const label = normalizeLabel(run.text);
    if (label === 'DETAILS') detailsX = run.x;
    else if (label === 'AMOUNT') amountEdge = run.x + run.width;
    else if (label === 'ENDING BALANCE') endingEdge = run.x + run.width;
  }
  if (detailsX === undefined || amountEdge === undefined) return null;
  return {
    detailsX,
    amountEdge,
    ...(endingEdge === undefined ? {} : { endingEdge }),
  };
}

function parseSignedAmount(token: string, currency: CurrencyCode): Money | null {
  const trimmed = token.trim();
  if (!/^[+-]?\d[\d.,]*$/.test(trimmed)) return null;
  const parsed = parseMoney(trimmed, currency);
  if (!parsed) return null;
  return money(parsed.minor, currency);
}

function cleanDetailToken(token: string): string | null {
  let text = token.trim();
  if (!text) return null;
  if (text.includes('|')) text = text.slice(text.lastIndexOf('|') + 1).trim();
  if (!text) return null;
  if (/^\d{6,}$/.test(text)) return null;
  if (text.length > 18 && !/\s/.test(text) && (text.match(/\d/g)?.length ?? 0) >= 6) {
    return null;
  }
  return text;
}

function classifyEntry(description: string): MutationEntryType {
  for (const rule of ENTRY_RULES) {
    if (rule.pattern.test(description)) return rule.type;
  }
  return 'other';
}

/**
 * Recognises Jenius's English E-STATEMENT from its E-STATEMENT page header,
 * wealth/cash summary sections, and DATE & TIME / DETAILS / AMOUNT tables.
 */
export function isJeniusEStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (!/\bE-STATEMENT\b/i.test(text) || !/\bJENIUS\b/i.test(text)) return false;
  return pages.some((page) => page.lines.some((line) => tableAnchors(line) !== null));
}

/** Parses Jenius E-STATEMENT account sections, balances, and transactions. */
export function parseJeniusEStatement(pages: Page[]): Statement[] {
  if (!isJeniusEStatement(pages)) return [];

  const text = allText(pages);
  const period = parseTitlePeriod(text);
  const sections: AccountSection[] = [];
  const sectionByKey = new Map<string, AccountSection>();
  const globalWarnings: Warning[] = [];
  let pendingHeading: AccountHeading | null = null;
  let active: ActiveTable | null = null;

  const warn: Warn = (code, message, page) => {
    globalWarnings.push({
      code,
      message,
      severity: 'warning',
      ...(page === undefined ? {} : { page }),
    });
  };

  const getSection = (heading: AccountHeading): AccountSection => {
    const key = `${heading.account}\u0000${heading.currency}`;
    let section = sectionByKey.get(key);
    if (!section) {
      section = {
        account: heading.account,
        currency: heading.currency,
        rows: [],
        warnings: [],
      };
      sectionByKey.set(key, section);
      sections.push(section);
    }
    return section;
  };

  const readRightmostUnsigned = (line: TextLine, currency: CurrencyCode): Money | null => {
    const runs = line.runs
      .filter((run) => /^\d[\d.,]*$/.test(run.text.trim()))
      .sort((a, b) => b.x + b.width - (a.x + a.width));
    const token = runs[0]?.text.trim();
    if (!token) return null;
    const parsed = parseMoney(token, currency);
    return parsed ? money(Math.abs(parsed.minor), currency) : null;
  };

  for (const page of pages) {
    for (const line of page.lines) {
      const heading = accountHeading(line);
      if (heading) {
        pendingHeading = heading;
        active = null;
        continue;
      }

      const anchors = tableAnchors(line);
      if (anchors) {
        const section = getSection(
          pendingHeading ?? { account: 'Rekening Utama', currency: 'IDR' },
        );
        active = { section, anchors };
        continue;
      }

      const upper = line.text.trim().toUpperCase();
      if (upper.startsWith('PREVIOUS BALANCE')) {
        if (!active) continue;
        const value = readRightmostUnsigned(line, active.section.currency);
        if (value && !active.section.opening) active.section.opening = value;
        continue;
      }
      if (upper.startsWith('ENDING BALANCE')) {
        if (!active) continue;
        const value = readRightmostUnsigned(line, active.section.currency);
        if (value) active.section.closing = value;
        continue;
      }

      if (!active) continue;
      const table = active;

      const firstRun = line.runs[0];
      const dateToken = firstRun?.text.trim() ?? '';
      const dateMatch =
        firstRun && firstRun.x <= 40
          ? /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\b/.exec(dateToken)
          : null;
      if (!dateMatch) continue;

      const month = monthNumber(dateMatch[2] ?? '');
      const year = Number(dateMatch[3]);
      const date = month === null ? null : buildDate(year, month, Number(dateMatch[1]));
      if (!date) {
        warn(
          'invalid-date',
          `Tanggal "${dateMatch[0]}" pada halaman ${page.number} bukan tanggal yang valid; baris dilewati.`,
          page.number,
        );
        continue;
      }

      const signedRuns = line.runs.filter((run) => /^[+-]\d[\d.,]*$/.test(run.text.trim()));
      const amountRun = signedRuns
        .map((run) => ({ run, distance: Math.abs(run.x + run.width - table.anchors.amountEdge) }))
        .sort((a, b) => a.distance - b.distance)
        .find((entry) => entry.distance <= 30)?.run;
      const amount = amountRun ? parseSignedAmount(amountRun.text, table.section.currency) : null;
      if (!amount) {
        warn(
          'missing-amount',
          `Transaksi pada halaman ${page.number} tanggal ${dateMatch[0]} tidak memiliki nominal yang dapat dibaca; baris dilewati.`,
          page.number,
        );
        continue;
      }

      let balance: Money | undefined;
      if (table.anchors.endingEdge !== undefined) {
        const endingEdge = table.anchors.endingEdge;
        const balanceRun = line.runs
          .filter((run) => /^\d[\d.,]*$/.test(run.text.trim()))
          .map((run) => ({
            run,
            distance: Math.abs(run.x + run.width - endingEdge),
          }))
          .sort((a, b) => a.distance - b.distance)
          .find((entry) => entry.distance <= 30)?.run;
        if (balanceRun) {
          const parsed = parseMoney(balanceRun.text.trim(), table.section.currency);
          if (parsed) balance = money(Math.abs(parsed.minor), table.section.currency);
        }
      }

      const detailParts: string[] = [];
      const seenParts = new Set<string>();
      const nearby = page.lines
        .filter((candidate) => Math.abs(candidate.y - line.y) <= 12)
        .sort((a, b) => b.y - a.y || (a.runs[0]?.x ?? 0) - (b.runs[0]?.x ?? 0));
      let time: string | undefined;
      for (const nearbyLine of nearby) {
        for (const run of nearbyLine.runs) {
          const token = run.text.trim();
          if (!token) continue;
          if (run.x <= 40 && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(token) && !time) {
            time = token;
            continue;
          }
          if (
            run.x >= table.anchors.detailsX - 10 &&
            run.x + run.width <= table.anchors.amountEdge - 40
          ) {
            const cleaned = cleanDetailToken(token);
            if (cleaned && !seenParts.has(cleaned)) {
              seenParts.add(cleaned);
              detailParts.push(cleaned);
            }
          }
        }
      }
      const description = detailParts.join(' ').replace(/\s+/g, ' ').trim();
      const kind = amount.minor < 0 ? 'debit' : 'credit';
      table.section.rows.push({
        date,
        ...(time ? { time } : {}),
        description: description || 'Transaksi Jenius',
        kind,
        entryType: classifyEntry(description),
        amount,
        ...(balance ? { balance } : {}),
        pages: [page.number],
      });
    }
  }

  const withRows = sections.filter((section) => section.rows.length > 0);
  const selected = withRows.length > 0 ? withRows : sections.slice(0, 1);
  if (selected.length === 0) return [];

  const statements: Statement[] = selected.map((section) => {
    const lastRow = section.rows[section.rows.length - 1];
    const closing = section.closing ?? lastRow?.balance;
    return {
      provider: 'Jenius',
      variant: 'e-statement',
      currency: section.currency,
      account: section.account,
      ...(period ? { period } : {}),
      ...(section.opening ? { openingBalance: section.opening } : {}),
      ...(closing ? { closingBalance: closing } : {}),
      rows: section.rows,
      warnings: [...section.warnings],
    };
  });
  if (globalWarnings.length > 0) statements[0]?.warnings.unshift(...globalWarnings);
  return statements;
}

export const jeniusEStatementAdapter: StatementAdapter = {
  id: 'jenius-e-statement',
  label: 'Jenius',
  matches: isJeniusEStatement,
  detectVariant: () => ({ status: 'variant', variant: 'e-statement' }),
  parse: parseJeniusEStatement,
};
