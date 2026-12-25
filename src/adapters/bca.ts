import {
  formatMoney,
  money,
  parseMoney,
  type CurrencyCode,
  type Money,
  type MutationKind,
  type Page,
  type Row,
  type RowTransferDestination,
  type Statement,
  type StatementPeriod,
  type StatementTotals,
  type TextLine,
  type TextRun,
  type Warning,
  type WarningCode,
} from '../model';
import { findRepeatedPageFurnitureTexts, isPageFurnitureLine } from './page-furniture';

const BANK_STRONG_MARKER = /BANK\s+CENTRAL\s+ASIA|(?:^|\n)[ \t]*BCA\b/i;
const TAGIHAN_PHRASE = /\bMUTASI\s+REKENING\s+TAGIHAN\b/i;
const STATEMENT_TITLE =
  /^\s*(?:LAPORAN\s+(?:REKENING|TRANSAKSI\s+REKENING)|REKENING\s+(?:TAHAPAN|KORAN)|MUTASI\s+REKENING)\b/im;
const DATE_FULL_PREFIX = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?=\s|$)/;
const DATE_SHORT_PREFIX = /^(\d{1,2})\/(\d{1,2})(?=\s|$)/;
const OPENING_LABEL = /^SALDO\s+AWAL\b/i;
const CLOSING_LABEL = /^SALDO\s+AKHIR\b/i;
const OTHER_SUMMARY_LABEL = /^(TOTAL\s+MUTASI|TOTAL\s+DEBIT|TOTAL\s+KREDIT|JUMLAH\s+MUTASI)\b/i;
const ACCOUNT_NUMBER_PATTERN =
  /\b(?:NO\.?|NOMOR)\s+REKENING\b\s*(?:BCA\s*)?[:=-]?\s*([0-9*•Xx][0-9*•Xx.\-\s]*)/gi;
const BCA_VA_DESTINATION_TOKEN = /\b\d{4}\/FTFVA\/[A-Z0-9]+\s+(\d{3,5})\/(.+?)\s+(\d{8,18})\b/i;
const BCA_VA_MARKER = /\/FTFVA\//i;
const BCA_VA_PREFIX =
  /^(?:(?:TRANSFER|TRSF|TRF|KIRIM|PINDAH)\s+(?:KE\s+)?)?(?:E-BANKING\s+(?:DB|CR)\s+)?\d{4}\/FTFVA\/[A-Z0-9]+\s+/i;

export function parseBcaTransferDestination(
  description: string,
): RowTransferDestination | undefined {
  const normalized = description.replace(/\s+/g, ' ').trim();
  if (!BCA_VA_MARKER.test(normalized)) return undefined;
  const label = normalized.replace(BCA_VA_PREFIX, '').trim() || normalized;
  const matched = BCA_VA_DESTINATION_TOKEN.exec(normalized);
  if (matched?.[1] && matched[2] && matched[3]) {
    return {
      kind: 'virtual-account',
      label,
      externalId: `VA:${matched[1]}:${matched[3]}`,
    };
  }
  return {
    kind: 'virtual-account',
    label,
  };
}

/** Hanya empat digit terakhir nomor rekening yang diambil dari preamble laporan. */
function accountLast4FromLine(text: string): string | null {
  let candidate: string | null = null;
  for (const match of text.matchAll(ACCOUNT_NUMBER_PATTERN)) {
    const digits = (match[1] ?? '').replace(/\D/g, '');
    if (digits.length < 4) continue;
    const last4 = digits.slice(-4);
    if (candidate !== null && candidate !== last4) return null;
    candidate = last4;
  }
  return candidate;
}

function bcaAccountName(variant: string): string {
  if (variant === 'rekening-koran') return 'Rekening Koran';
  if (variant === 'rekening-tahapan') return 'Rekening Tahapan';
  return 'Rekening';
}

const HEADER_TOKENS = new Set([
  'TANGGAL',
  'KETERANGAN',
  'CBG',
  'MUTASI',
  'SALDO',
  'DEBIT',
  'KREDIT',
  'DB',
  'CR',
]);
const EDGE_TOLERANCE = 4;

/** Pola baris dekoratif/footer/header yang boleh diabaikan di dalam tubuh tabel. */
const IGNORED_LINE_PATTERNS: RegExp[] = [
  /^PT BANK CENTRAL ASIA\b/i,
  /^BANK CENTRAL ASIA\b/i,
  /^BCA\s*$/i,
  /^LAPORAN REKENING\b/i,
  /^REKENING (TAHAPAN|KORAN)\b/i,
  /^NO\.?\s*REKENING\b/i,
  /^NOMOR REKENING\b/i,
  /^(NAMA|PERIODE|MATA UANG|CABANG|ALAMAT|LEMBAR)\s*[:=-]/i,
  /^(DICETAK|TANGGAL CETAK)\b/i,
  /^HALAMAN\s+\d+\b/i,
  /^[-=_*\s]+$/,
  /\bHALAMAN\s+\d+\s*(DARI|\/)\s*\d+\b/i,
];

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

interface ColumnAnchors {
  debitX?: number;
  creditX?: number;
  mutasiX?: number;
  balanceX?: number;
  cbgX?: number;
  dateX?: number;
  descriptionX?: number;
}

type TableMode = 'dual' | 'single' | 'unknown';

type Band =
  'debit' | 'credit' | 'mutation' | 'balance' | 'cbg' | 'description' | 'ignored' | 'unknown';

type MutationMarker = 'DB' | 'CR';

interface ParsedNumbers {
  debit?: Money;
  credit?: Money;
  balance?: Money;
}

interface LineContent {
  texts: string[];
  numbers: ParsedNumbers;
  fatal: boolean;
}

interface DraftRow {
  date: string;
  descriptionParts: string[];
  kind?: MutationKind;
  amount?: Money;
  balance?: Money;
  pages: number[];
  invalid: boolean;
  page: number;
}

interface MonthYear {
  year: number;
  month: number;
}

interface PeriodContext {
  raw: string | null;
  months: MonthYear[];
}

type SummaryField = 'opening' | 'closing' | 'credit' | 'debit' | 'count';

interface SummaryPattern {
  field: SummaryField;
  label: string;
  regex: RegExp;
}

const SUMMARY_PATTERNS: SummaryPattern[] = [
  { field: 'opening', label: 'Saldo awal', regex: /\bSALDO\s+AWAL\b/gi },
  { field: 'closing', label: 'Saldo akhir', regex: /\bSALDO\s+AKHIR\b/gi },
  {
    field: 'credit',
    label: 'Mutasi CR',
    regex: /\b(?:(?:TOTAL|JUMLAH)\s+)?MUTASI\s+(?:CR|CREDIT|KREDIT)\b/gi,
  },
  {
    field: 'debit',
    label: 'Mutasi DB',
    regex: /\b(?:(?:TOTAL|JUMLAH)\s+)?MUTASI\s+(?:DB|DEBIT)\b/gi,
  },
  {
    field: 'count',
    label: 'Jumlah transaksi',
    regex: /\b(?:JUMLAH|TOTAL|BANYAKNYA)\s+TRANSAKSI\b/gi,
  },
];

const SUMMARY_LABEL_SCAN =
  /(?:SALDO\s+AWAL|SALDO\s+AKHIR|(?:(?:TOTAL|JUMLAH)\s+)?MUTASI\s+(?:CR|CREDIT|KREDIT|DB|DEBIT)|(?:JUMLAH|TOTAL|BANYAKNYA)\s+TRANSAKSI)/gi;

function isSummaryOnlyLine(text: string): boolean {
  const trimmed = text.trim();
  const rest = trimmed.replace(SUMMARY_LABEL_SCAN, '').trim();
  return rest !== trimmed && /^[\s:;=.,/*-]*$/.test(rest);
}

interface SummaryOccurrence {
  field: SummaryField;
  label: string;
  start: number;
  end: number;
}

type Warn = (code: WarningCode, message: string, page?: number) => void;

function allText(pages: Page[]): string {
  return pages.map((page) => page.lines.map((line) => line.text).join('\n')).join('\n');
}

/** Penanda BCA boleh berasal dari header bank, judul, atau kalimat catatan yang menyebut BCA / tagihan. */
function hasBcaMarker(text: string): boolean {
  if (BANK_STRONG_MARKER.test(text)) return true;
  if (TAGIHAN_PHRASE.test(text)) return true;
  return text.split('\n').some((rawLine) => {
    const line = rawLine.trim();
    if (!/\bBCA\b/i.test(line)) return false;
    if (DATE_FULL_PREFIX.test(line) || DATE_SHORT_PREFIX.test(line)) return false;
    return /\b(MUTASI|REKENING|TAGIHAN|CATATAN|LAPORAN|DOKUMEN|INFORMASI|BUKTI|BERHAK|KOREKSI)\b/i.test(
      line,
    );
  });
}

function hasStatementTitle(text: string): boolean {
  return STATEMENT_TITLE.test(text) || TAGIHAN_PHRASE.test(text);
}

function headerTokensOf(line: TextLine): string[] {
  return line.text
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .map((token) => token.replace(/[:.-]/g, ''))
    .filter(Boolean);
}

function hasTahapanColumnHeader(pages: Page[]): boolean {
  const required = ['TANGGAL', 'KETERANGAN', 'CBG', 'MUTASI', 'SALDO'];
  return pages.some((page) =>
    page.lines.some((line) => {
      const tokens = headerTokensOf(line);
      return required.every((token) => tokens.includes(token));
    }),
  );
}

function summaryLabelMask(text: string): number {
  let mask = 0;
  for (const line of text.split('\n')) {
    if (/\bSALDO\s+AWAL\b/i.test(line)) mask |= 1;
    if (/\bSALDO\s+AKHIR\b/i.test(line)) mask |= 2;
    if (/\bMUTASI\s+(?:CR|CREDIT|KREDIT)\b/i.test(line)) mask |= 4;
    if (/\bMUTASI\s+(?:DB|DEBIT)\b/i.test(line)) mask |= 8;
  }
  return mask;
}

/**
 * Deteksi berdasarkan isi laporan: penanda BCA + judul + header kolom, atau
 * kombinasi khas REKENING TAHAPAN (judul, header kolom lengkap, PERIODE, MATA
 * UANG, dan label ringkasan footer) yang tidak bergantung pada kata "BCA".
 */
export function isBcaStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (hasBcaMarker(text) && hasStatementTitle(text)) {
    return pages.some((page) => page.lines.some((line) => isColumnHeader(line)));
  }

  const hasTahapanSignature =
    /\bREKENING\s+TAHAPAN\b/i.test(text) &&
    hasTahapanColumnHeader(pages) &&
    /\bPERIODE\b/i.test(text) &&
    /\bMATA\s+UANG\b/i.test(text) &&
    countBits(summaryLabelMask(text)) >= 2;
  return hasTahapanSignature;
}

function countBits(mask: number): number {
  let count = 0;
  let value = mask;
  while (value > 0) {
    count += value & 1;
    value >>= 1;
  }
  return count;
}

function detectCurrency(text: string): CurrencyCode {
  const match = /MATA\s+UANG\s*[:-]?\s*([A-Z]{3})\b/i.exec(text);
  return match?.[1]?.toUpperCase() ?? 'IDR';
}

export type BcaVariantDetection =
  { status: 'variant'; variant: string } | { status: 'ambiguous'; variants: string[] };

const TAHAPAN_TITLE_PATTERN =
  /^\s*(?:(?:LAPORAN|MUTASI)\s+(?:TRANSAKSI\s+)?)?REKENING\s+TAHAPAN\b/i;
const KORAN_TITLE_PATTERN = /^\s*(?:(?:LAPORAN|MUTASI)\s+(?:TRANSAKSI\s+)?)?REKENING\s+KORAN\b/i;

/**
 * Menentukan varian dari judul di area atas laporan (sebelum header tabel
 * pertama di halaman itu), bukan nama berkas atau teks bebas di baris
 * lanjutan transaksi. Bila dua judul varian muncul, hasilnya ambigu.
 */
export function detectBcaVariant(pages: Page[]): BcaVariantDetection {
  const found = new Set<string>();
  for (const page of pages) {
    const headerLines = page.lines.filter((line) => isColumnHeader(line));
    if (headerLines.length === 0) continue;
    const tableTop = Math.max(...headerLines.map((line) => line.y));
    for (const line of page.lines) {
      if (line.y <= tableTop) continue;
      const trimmed = line.text.trim();
      if (!trimmed) continue;
      if (TAHAPAN_TITLE_PATTERN.test(trimmed)) found.add('rekening-tahapan');
      if (KORAN_TITLE_PATTERN.test(trimmed)) found.add('rekening-koran');
    }
  }
  const variants = [...found];
  if (variants.length > 1) return { status: 'ambiguous', variants };
  return { status: 'variant', variant: variants[0] ?? 'rekening' };
}

function parseYearToken(token: string): number | null {
  let year = Number(token);
  if (token.length === 2) year += 2000;
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  return year;
}

function buildIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (monthDays === undefined || day > monthDays) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseFullDate(dayText: string, monthText: string, yearText: string): string | null {
  const year = parseYearToken(yearText);
  if (year === null) return null;
  return buildIsoDate(year, Number(monthText), Number(dayText));
}

function monthsFromPeriodText(raw: string): MonthYear[] {
  const pairs: MonthYear[] = [];
  const monthYearPattern = /\b(?:(\d{1,2})\s+)?([A-Za-z]+)\s+(\d{2,4})\b/g;
  for (const found of raw.matchAll(monthYearPattern)) {
    const month = MONTH_NUMBERS[(found[2] ?? '').toUpperCase()] ?? null;
    const year = parseYearToken(found[3] ?? '');
    if (month !== null && year !== null) pairs.push({ year, month });
  }

  if (pairs.length === 0) {
    const fullDatePattern = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/g;
    for (const found of raw.matchAll(fullDatePattern)) {
      const month = Number(found[2]);
      const year = parseYearToken(found[3] ?? '');
      if (month >= 1 && month <= 12 && year !== null) pairs.push({ year, month });
    }
  }

  if (pairs.length === 0) return [];

  const unique = new Map<number, MonthYear>();
  for (const pair of pairs) unique.set(pair.year * 12 + pair.month, pair);
  const ordered = [...unique.values()].sort(
    (a, b) => a.year * 12 + a.month - (b.year * 12 + b.month),
  );
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (!first || !last) return [];

  const start = first.year * 12 + first.month;
  const end = last.year * 12 + last.month;
  const months: MonthYear[] = [];
  if (end - start <= 24) {
    for (let key = start; key <= end; key += 1) {
      months.push({ year: Math.floor((key - 1) / 12), month: ((key - 1) % 12) + 1 });
    }
  } else {
    months.push(...ordered);
  }
  return months;
}

function parsePeriod(text: string): PeriodContext {
  const candidates: string[] = [];
  for (const match of text.matchAll(/^[ \t]*PERIODE\b\s*[:=-]?\s*([^\n]+)/gim)) {
    const raw = (match[1] ?? '').trim();
    if (raw) candidates.push(raw);
  }
  if (candidates.length === 0) {
    for (const match of text.matchAll(/\bPERIODE\s*[:=]\s*([^\n]+)/gi)) {
      const raw = (match[1] ?? '').trim();
      if (raw) candidates.push(raw);
    }
  }
  const firstRaw = candidates[0];
  if (firstRaw === undefined) return { raw: null, months: [] };

  for (const raw of candidates) {
    const months = monthsFromPeriodText(raw);
    if (months.length > 0) return { raw, months };
  }
  return { raw: firstRaw, months: [] };
}

function statementPeriodOf(period: PeriodContext): StatementPeriod | undefined {
  if (period.months.length === 0) return undefined;
  const months = period.months.map(
    (entry) => `${entry.year}-${String(entry.month).padStart(2, '0')}`,
  );
  return period.raw === null ? { months } : { months, raw: period.raw };
}

function pageHeaderText(page: Page): string | null {
  const headerLines = page.lines.filter((line) => isColumnHeader(line));
  if (headerLines.length === 0) return null;
  const tableTop = Math.max(...headerLines.map((line) => line.y));
  return page.lines
    .filter((line) => line.y > tableTop)
    .sort((a, b) => b.y - a.y)
    .map((line) => line.text)
    .join('\n');
}

function declaredPagePeriod(page: Page): PeriodContext | null {
  const headerText = pageHeaderText(page);
  if (headerText === null) return null;
  const parsed = parsePeriod(headerText);
  return parsed.raw === null ? null : parsed;
}

function periodKey(entry: MonthYear): number {
  return entry.year * 12 + entry.month;
}

function monthsAreContiguous(monthLists: MonthYear[][]): boolean {
  const keys = new Set<number>();
  for (const months of monthLists) {
    for (const entry of months) keys.add(periodKey(entry));
  }
  const ordered = [...keys].sort((a, b) => a - b);
  return ordered.every((key, index) => index === 0 || key === (ordered[index - 1] ?? NaN) + 1);
}

function resolveShortDate(
  dayText: string,
  monthText: string,
  period: PeriodContext,
  pageNumber: number,
  warn: Warn,
): string | null {
  const day = Number(dayText);
  const month = Number(monthText);
  const shown = `${dayText}/${monthText}`;

  if (
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 31
  ) {
    warn(
      'invalid-date',
      `Date "${shown}" on page ${pageNumber} is not a valid calendar date; the row was skipped.`,
      pageNumber,
    );
    return null;
  }

  if (period.months.length === 0) {
    const reason =
      period.raw === null ? 'PERIOD not found' : `PERIOD "${period.raw}" could not be read`;
    warn(
      'period-missing',
      `The year for date "${shown}" on page ${pageNumber} could not be determined (${reason}); the row was skipped without guessing.`,
      pageNumber,
    );
    return null;
  }

  let year: number | null = null;
  if (period.months.length === 1) {
    const single = period.months[0];
    if (!single) return null;
    if (month === single.month) year = single.year;
    else if (single.month === 12 && month === 1) year = single.year + 1;
    else if (single.month === 1 && month === 12) year = single.year - 1;
  } else {
    const matches = period.months.filter((entry) => entry.month === month);
    if (matches.length === 1) year = matches[0]?.year ?? null;
  }

  if (year === null) {
    warn(
      'invalid-date',
      `The year for date "${shown}" on page ${pageNumber} could not be confirmed from the report period; the row was skipped without guessing.`,
      pageNumber,
    );
    return null;
  }

  const iso = buildIsoDate(year, month, day);
  if (!iso) {
    warn(
      'invalid-date',
      `Date "${shown}" on page ${pageNumber} is not a valid calendar date; the row was skipped.`,
      pageNumber,
    );
    return null;
  }
  return iso;
}

function isColumnHeader(line: TextLine): boolean {
  const text = line.text.trim();
  if (!text) return false;
  if (DATE_FULL_PREFIX.test(text) || DATE_SHORT_PREFIX.test(text)) return false;
  if (/\d/.test(text)) return false;
  const tokens = text
    .toUpperCase()
    .split(/\s+/)
    .map((token) => token.replace(/[:.-]/g, ''))
    .filter(Boolean);
  if (tokens.length < 2) return false;
  if (!tokens.every((token) => HEADER_TOKENS.has(token))) return false;
  return new Set(tokens).size >= 2;
}

function updateAnchors(line: TextLine, anchors: ColumnAnchors): void {
  for (const run of line.runs) {
    const label = run.text
      .trim()
      .replace(/[:.-]+$/, '')
      .toUpperCase();
    if (label === 'TANGGAL') anchors.dateX = run.x;
    else if (label === 'KETERANGAN') anchors.descriptionX = run.x;
    else if (label === 'CBG') anchors.cbgX = run.x;
    else if (label === 'MUTASI') anchors.mutasiX = run.x;
    else if (label === 'SALDO') anchors.balanceX = run.x;
    else if (label === 'DEBIT') anchors.debitX = run.x;
    else if (label === 'KREDIT') anchors.creditX = run.x;
  }
}

function tableMode(anchors: ColumnAnchors): TableMode {
  if (anchors.debitX !== undefined && anchors.creditX !== undefined) return 'dual';
  if (anchors.mutasiX !== undefined) return 'single';
  return 'unknown';
}

function bandFor(run: Pick<TextRun, 'x' | 'width'>, anchors: ColumnAnchors): Band {
  const mode = tableMode(anchors);
  const centerX = run.x + run.width / 2;
  const rightEdge = run.x + run.width;

  if (mode === 'dual') {
    const bands: { x: number; band: 'debit' | 'credit' | 'balance' }[] = [
      { x: anchors.debitX ?? 0, band: 'debit' },
      { x: anchors.creditX ?? 0, band: 'credit' },
    ];
    if (anchors.balanceX !== undefined) bands.push({ x: anchors.balanceX, band: 'balance' });
    bands.sort((a, b) => a.x - b.x);
    const first = bands[0];
    if (!first) return 'unknown';
    if (rightEdge < first.x - EDGE_TOLERANCE) return 'description';
    let chosen: Band = first.band;
    for (const entry of bands) {
      if (rightEdge >= entry.x - EDGE_TOLERANCE) chosen = entry.band;
    }
    return chosen;
  }

  if (mode === 'single') {
    const mutasiX = anchors.mutasiX ?? 0;
    const balanceX = anchors.balanceX;
    if (balanceX === undefined) {
      if (rightEdge >= mutasiX - EDGE_TOLERANCE) return 'mutation';
    } else if (balanceX >= mutasiX) {
      if (rightEdge >= balanceX - EDGE_TOLERANCE) return 'balance';
      if (rightEdge >= mutasiX - EDGE_TOLERANCE) return 'mutation';
    } else {
      if (rightEdge >= mutasiX - EDGE_TOLERANCE) return 'mutation';
      if (rightEdge >= balanceX - EDGE_TOLERANCE) return 'balance';
    }

    if (anchors.cbgX !== undefined) {
      if (centerX >= anchors.cbgX - EDGE_TOLERANCE) return 'cbg';
      return 'description';
    }
    const descX = anchors.descriptionX ?? anchors.dateX ?? 0;
    const midpoint = (descX + mutasiX) / 2;
    return centerX >= midpoint ? 'ignored' : 'description';
  }

  return 'unknown';
}

function looksLikeAmount(text: string): boolean {
  return /^[+(-]?\d[\d.,\s]*\)?-?$/.test(text);
}

function isMarkerToken(text: string): MutationMarker | null {
  const match = /^\(?(DB|CR)\)?\.?$/i.exec(text.trim());
  if (!match) return null;
  return (match[1] ?? '').toUpperCase() as MutationMarker;
}

function splitAmountMarker(text: string): { numberText: string; marker: MutationMarker } | null {
  const match = /^(.+?)\s*\(?(DB|CR)\)?\.?$/i.exec(text.trim());
  if (!match) return null;
  const numberText = (match[1] ?? '').trim();
  const marker = (match[2] ?? '').toUpperCase() as MutationMarker;
  if (!numberText || !looksLikeAmount(numberText)) return null;
  return { numberText, marker };
}

function isCbgToken(text: string): boolean {
  return text.length <= 6 && !/\s/.test(text);
}

function readLineContent(
  line: TextLine,
  datePrefixLength: number | null,
  anchors: ColumnAnchors,
  currency: CurrencyCode,
  pageNumber: number,
  warn: Warn,
): LineContent {
  const mode = tableMode(anchors);
  const texts: string[] = [];
  const numbers: ParsedNumbers = {};
  let fatal = false;
  let stripPrefixPending = datePrefixLength !== null;

  // Mode dua kolom (Debit/Kredit).
  let sawDebit = false;
  let sawCredit = false;

  // Mode satu kolom MUTASI.
  let mutationAmount: Money | undefined;
  let mutationMarker: MutationMarker | undefined;
  let mutationGeometry: { x: number; width: number } | undefined;

  // Saldo dipakai di kedua mode.
  let sawBalance = false;
  let balanceConflict = false;

  const setBalance = (magnitude: Money): void => {
    if (balanceConflict) return;
    if (sawBalance) {
      balanceConflict = true;
      delete numbers.balance;
      warn('unparsed-line', `A duplicate balance on page ${pageNumber} was ignored.`, pageNumber);
      return;
    }
    sawBalance = true;
    numbers.balance = magnitude;
  };

  const setDualMutation = (kind: 'debit' | 'credit', magnitude: Money): void => {
    if (sawDebit || sawCredit) {
      fatal = true;
      warn(
        'unparsed-line',
        `One line on page ${pageNumber} contains more than one debit/credit amount.`,
        pageNumber,
      );
      return;
    }
    if (kind === 'debit') {
      sawDebit = true;
      numbers.debit = money(-magnitude.minor, currency);
    } else {
      sawCredit = true;
      numbers.credit = magnitude;
    }
  };

  const addSingleMarker = (marker: MutationMarker): void => {
    if (mutationMarker && mutationMarker !== marker) {
      fatal = true;
      warn(
        'unparsed-line',
        `Conflicting duplicate transaction markers on page ${pageNumber}.`,
        pageNumber,
      );
      return;
    }
    mutationMarker = marker;
  };

  const setSingleAmount = (
    magnitude: Money,
    inlineMarker: MutationMarker | undefined,
    geometry: { x: number; width: number },
  ): void => {
    if (mutationAmount) {
      fatal = true;
      warn(
        'unparsed-line',
        `One line on page ${pageNumber} contains more than one transaction amount.`,
        pageNumber,
      );
      return;
    }
    mutationAmount = magnitude;
    mutationGeometry = geometry;
    if (inlineMarker) addSingleMarker(inlineMarker);
  };

  for (const run of line.runs) {
    let text = run.text.trim();
    if (!text) continue;

    if (stripPrefixPending) {
      stripPrefixPending = false;
      const prefixLength = datePrefixLength ?? 0;
      if (prefixLength > 0 && text.length >= prefixLength) {
        text = text.slice(prefixLength).trim();
      }
      if (!text) continue;
    }

    const band = bandFor(run, anchors);

    if (mode === 'single') {
      const marker = isMarkerToken(text);
      if (marker) {
        const afterAmount =
          mutationGeometry !== undefined &&
          run.x >= mutationGeometry.x + mutationGeometry.width - 2;
        if (band === 'mutation' || (band !== 'description' && afterAmount)) {
          addSingleMarker(marker);
          continue;
        }
      }

      const split = splitAmountMarker(text);
      const rawNumber = split ? split.numberText : looksLikeAmount(text) ? text : null;

      if (rawNumber !== null) {
        const value = parseMoney(rawNumber, currency);
        if (!value) {
          if (band === 'description') {
            texts.push(text);
          } else if (band === 'balance') {
            warn(
              'invalid-amount',
              `Balance "${text}" on page ${pageNumber} could not be read and was ignored.`,
              pageNumber,
            );
          } else if (band !== 'cbg' && band !== 'ignored') {
            fatal = true;
            warn(
              'invalid-amount',
              `Amount "${text}" on page ${pageNumber} could not be read.`,
              pageNumber,
            );
          }
          continue;
        }

        const magnitude = money(Math.abs(value.minor), currency);
        if (band === 'balance') {
          if (split) {
            warn(
              'unparsed-line',
              `Balance "${text}" on page ${pageNumber} has an unrecognized marker and was ignored.`,
              pageNumber,
            );
          } else {
            setBalance(magnitude);
          }
        } else if (band === 'mutation') {
          setSingleAmount(magnitude, split?.marker, { x: run.x, width: run.width });
        } else if (band === 'description') {
          texts.push(text);
        } else if ((band === 'cbg' || band === 'ignored') && !isCbgToken(text)) {
          texts.push(text);
        } else if (band !== 'cbg' && band !== 'ignored') {
          fatal = true;
          warn(
            'unparsed-line',
            `Amount on page ${pageNumber} is outside the recognized transaction columns.`,
            pageNumber,
          );
        }
        continue;
      }

      if ((band === 'cbg' || band === 'ignored') && isCbgToken(text)) continue;
      texts.push(text);
      continue;
    }

    // Mode dua kolom atau header kolom belum lengkap.
    if (!looksLikeAmount(text)) {
      texts.push(text);
      continue;
    }
    if (band === 'description') {
      texts.push(text);
      continue;
    }
    if (band === 'unknown' || (band !== 'debit' && band !== 'credit' && band !== 'balance')) {
      fatal = true;
      warn(
        'unparsed-line',
        `Amount on page ${pageNumber} is outside the recognized transaction columns.`,
        pageNumber,
      );
      continue;
    }

    const value = parseMoney(text, currency);
    if (!value) {
      if (band === 'balance') {
        warn(
          'invalid-amount',
          `Balance "${text}" on page ${pageNumber} could not be read and was ignored.`,
          pageNumber,
        );
      } else {
        fatal = true;
        warn(
          'invalid-amount',
          `Amount "${text}" on page ${pageNumber} could not be read.`,
          pageNumber,
        );
      }
      continue;
    }

    const magnitude = money(Math.abs(value.minor), currency);
    if (band === 'balance') setBalance(magnitude);
    else if (band === 'debit' || band === 'credit') setDualMutation(band, magnitude);
  }

  if (mode === 'single' && mutationAmount) {
    if ((mutationMarker ?? 'CR') === 'DB') {
      numbers.debit = money(-mutationAmount.minor, currency);
    } else {
      numbers.credit = mutationAmount;
    }
  }

  return { texts, numbers, fatal };
}

function describe(parts: string[]): string {
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function findSummaryOccurrences(text: string): SummaryOccurrence[] {
  const raw: SummaryOccurrence[] = [];
  for (const pattern of SUMMARY_PATTERNS) {
    for (const match of text.matchAll(pattern.regex)) {
      raw.push({
        field: pattern.field,
        label: pattern.label,
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  raw.sort((a, b) => a.start - b.start || b.end - a.end);
  const selected: SummaryOccurrence[] = [];
  for (const occurrence of raw) {
    const previous = selected[selected.length - 1];
    if (previous && occurrence.start < previous.end) continue;
    selected.push(occurrence);
  }
  return selected;
}

function looksLikeSummaryLine(text: string, occurrences: SummaryOccurrence[]): boolean {
  const first = occurrences[0];
  if (!first) return false;
  const prefix = text.slice(0, first.start).trim();
  if (prefix && !/^[\s:;•*=-]+$/.test(prefix)) return false;

  for (let index = 0; index < occurrences.length; index += 1) {
    const occurrence = occurrences[index];
    const next = occurrences[index + 1];
    if (!occurrence) continue;
    const segment = text.slice(occurrence.end, next ? next.start : text.length);
    if (/\d/.test(segment)) return true;
  }
  return isSummaryOnlyLine(text);
}

function isDatedText(normalized: string): boolean {
  return DATE_FULL_PREFIX.test(normalized) || DATE_SHORT_PREFIX.test(normalized);
}

/**
 * Membaca laporan rekening BCA berformat teks. Mendukung varian berkolom
 * Debit/Kredit bertanggal lengkap dan varian REKENING TAHAPAN berkolom MUTASI
 * tunggal (DB/kredit) bertanggal DD/MM dengan tahun dari PERIODE. Mengembalikan
 * daftar kosong bila isi halaman bukan laporan BCA. Tidak pernah menebak angka
 * atau tahun: baris bermasalah dilewati dan dicatat sebagai peringatan.
 */
export function parseBca(pages: Page[]): Statement[] {
  if (!isBcaStatement(pages)) return [];

  const text = allText(pages);
  const detection = detectBcaVariant(pages);
  if (detection.status === 'ambiguous') return [];
  const variant = detection.variant;
  const currency = detectCurrency(text);
  const pageDeclarations = pages.map((page) => ({
    pageNumber: page.number,
    period: declaredPagePeriod(page),
  }));
  const validDeclarations = pageDeclarations.filter(
    (entry): entry is { pageNumber: number; period: PeriodContext } =>
      entry.period !== null && entry.period.months.length > 0,
  );
  const primaryDeclaration = validDeclarations[0];
  const period = primaryDeclaration?.period ?? parsePeriod(text);
  const periodInfo = statementPeriodOf(period);
  const conflictOverall =
    validDeclarations.length > 1 &&
    !monthsAreContiguous(validDeclarations.map((entry) => entry.period.months));
  const repeatedLineTexts = findRepeatedPageFurnitureTexts(pages, isColumnHeader, isDatedText);
  const warnings: Warning[] = [];
  const rows: Row[] = [];
  const accountLast4Candidates = new Set<string>();
  const anchors: ColumnAnchors = {};
  const totals: StatementTotals = {};
  let opening: Money | undefined;
  let closing: Money | undefined;
  let current: DraftRow | null = null;

  const warn: Warn = (code, message, page) => {
    warnings.push(
      page === undefined
        ? { code, message, severity: 'warning' }
        : { code, message, severity: 'warning', page },
    );
  };

  if (conflictOverall) {
    const primaryPage = primaryDeclaration?.pageNumber;
    for (const entry of validDeclarations) {
      if (monthsAreContiguous([period.months, entry.period.months])) continue;
      warn(
        'period-mismatch',
        `PERIOD on page ${entry.pageNumber} ("${entry.period.raw ?? ''}") conflicts with the report's main period${primaryPage === undefined ? '' : ` on page ${primaryPage}`} ("${period.raw ?? ''}"). Short-dated rows on page ${entry.pageNumber} were skipped without guessing the year.`,
        entry.pageNumber,
      );
    }
  }

  const finalize = (): void => {
    if (!current) return;
    const draft = current;
    current = null;
    if (draft.invalid) return;
    if (!draft.kind || !draft.amount) {
      const label = describe(draft.descriptionParts) || 'tanpa keterangan';
      warn(
        'missing-amount',
        `Transaction "${label}" on page ${draft.page} has no readable amount; the row was skipped.`,
        draft.page,
      );
      return;
    }
    const description = describe(draft.descriptionParts);
    const transferDestination =
      draft.kind === 'debit' ? parseBcaTransferDestination(description) : undefined;
    rows.push({
      date: draft.date,
      description,
      kind: draft.kind,
      ...(transferDestination ? { transferDestination } : {}),
      amount: draft.amount,
      ...(draft.balance ? { balance: draft.balance } : {}),
      pages: [...draft.pages].sort((a, b) => a - b),
    });
  };

  const assignOpening = (value: Money, pageNumber: number): void => {
    if (opening) {
      if (opening.minor !== value.minor || opening.currency !== value.currency) {
        warn(
          'balance-mismatch',
          `Opening balance on page ${pageNumber} (${formatMoney(value)}) differs from the value already recorded (${formatMoney(opening)}); the first value was used.`,
          pageNumber,
        );
      }
      return;
    }
    opening = value;
  };

  const assignClosing = (value: Money, pageNumber: number): void => {
    if (closing) {
      if (closing.minor !== value.minor || closing.currency !== value.currency) {
        warn(
          'balance-mismatch',
          `Closing balance on page ${pageNumber} (${formatMoney(value)}) differs from the value already recorded (${formatMoney(closing)}); the first value was used.`,
          pageNumber,
        );
      }
      return;
    }
    closing = value;
  };

  const assignTotal = (field: 'credit' | 'debit', value: Money, pageNumber: number): void => {
    const existing = totals[field];
    if (existing) {
      if (existing.minor !== value.minor || existing.currency !== value.currency) {
        const name = field === 'credit' ? 'kredit' : 'debit';
        warn(
          'total-mismatch',
          `Transaction total ${name} on page ${pageNumber} (${formatMoney(value)}) differs from the previous summary (${formatMoney(existing)}); the first value was used.`,
          pageNumber,
        );
      }
      return;
    }
    totals[field] = value;
  };

  const assignCount = (value: number, pageNumber: number): void => {
    if (totals.transactionCount !== undefined) {
      if (totals.transactionCount !== value) {
        warn(
          'count-mismatch',
          `Transaction count on page ${pageNumber} (${value}) differs from the previous summary (${totals.transactionCount}); the first value was used.`,
          pageNumber,
        );
      }
      return;
    }
    totals.transactionCount = value;
  };

  const assignSideCount = (field: 'credit' | 'debit', value: number, pageNumber: number): void => {
    const key = field === 'credit' ? 'creditCount' : 'debitCount';
    const existing = totals[key];
    if (existing !== undefined) {
      if (existing !== value) {
        const name = field === 'credit' ? 'kredit' : 'debit';
        warn(
          'count-mismatch',
          `Transaction count ${name} on page ${pageNumber} (${value}) differs from the previous summary (${existing}); the first value was used.`,
          pageNumber,
        );
      }
      return;
    }
    totals[key] = value;
  };

  const applySummary = (
    target: 'awal' | 'akhir',
    content: LineContent,
    pageNumber: number,
  ): void => {
    if (content.numbers.debit || content.numbers.credit) {
      if (!content.fatal) {
        warn(
          'unparsed-line',
          `Balance summary row ${target} on page ${pageNumber} contains an unrecognized transaction amount.`,
          pageNumber,
        );
      }
      return;
    }
    if (content.numbers.balance) {
      if (target === 'awal') assignOpening(content.numbers.balance, pageNumber);
      else assignClosing(content.numbers.balance, pageNumber);
    } else {
      warn(
        'missing-amount',
        `Balance ${target} on page ${pageNumber} could not be read.`,
        pageNumber,
      );
    }
  };

  const parseSummaryLine = (
    trimmed: string,
    occurrences: SummaryOccurrence[],
    pageNumber: number,
  ): void => {
    for (let index = 0; index < occurrences.length; index += 1) {
      const occurrence = occurrences[index];
      if (!occurrence) continue;
      const next = occurrences[index + 1];
      const segment = trimmed.slice(occurrence.end, next ? next.start : trimmed.length).trim();

      if (occurrence.field === 'count') {
        const token = /-?\d[\d.,]*/.exec(segment)?.[0];
        if (!token) {
          warn(
            'missing-amount',
            `Transaction count on page ${pageNumber} was not found in the summary.`,
            pageNumber,
          );
          continue;
        }
        const digits = token.replace(/[.,]/g, '');
        const count = Number(digits);
        if (!/^\d+$/.test(digits) || !Number.isSafeInteger(count)) {
          warn(
            'invalid-amount',
            `Transaction count on page ${pageNumber} could not be read: "${token}".`,
            pageNumber,
          );
          continue;
        }
        assignCount(count, pageNumber);
        continue;
      }

      const tokenMatch = /[-+]?\(?\d[\d.,]*\)?-?/.exec(segment);
      const token = tokenMatch?.[0];
      if (!token || tokenMatch?.index === undefined) {
        warn(
          'missing-amount',
          `Summary value "${occurrence.label}" on page ${pageNumber} was not found.`,
          pageNumber,
        );
        continue;
      }
      const parsed = parseMoney(token, currency);
      if (!parsed) {
        warn(
          'invalid-amount',
          `Summary value "${occurrence.label}" on page ${pageNumber} could not be read: "${token}".`,
          pageNumber,
        );
        continue;
      }
      if (occurrence.field === 'opening') {
        assignOpening(parsed, pageNumber);
      } else if (occurrence.field === 'closing') {
        assignClosing(parsed, pageNumber);
      } else {
        assignTotal(occurrence.field, money(Math.abs(parsed.minor), parsed.currency), pageNumber);
        const tail = segment
          .slice(tokenMatch.index + token.length)
          .trim()
          .replace(/^\)/, '')
          .trim();
        const countMatch = /^(\d[\d.,]*)(?:\s+transaksi)?$/i.exec(tail);
        if (countMatch?.[1]) {
          const digits = countMatch[1].replace(/[.,]/g, '');
          const count = Number(digits);
          if (/^\d+$/.test(digits) && Number.isSafeInteger(count)) {
            assignSideCount(occurrence.field, count, pageNumber);
          }
        }
      }
    }
  };

  pages.forEach((page, pageIndex) => {
    const declaration = pageDeclarations[pageIndex]?.period ?? null;
    const pagePeriod = declaration ?? period;
    const pagePeriodConflicted =
      declaration !== null &&
      declaration.months.length > 0 &&
      conflictOverall &&
      !monthsAreContiguous([period.months, declaration.months]);
    const pageHeaderLines = page.lines.filter((line) => isColumnHeader(line));
    const pageHasColumnHeader = pageHeaderLines.length > 0;
    const pageTableTopY = pageHasColumnHeader
      ? Math.max(...pageHeaderLines.map((line) => line.y))
      : undefined;
    let pastPageHeader = !pageHasColumnHeader;
    for (const line of page.lines) {
      const trimmed = line.text.replace(/\s+/g, ' ').trim();
      if (!trimmed) continue;

      if (isColumnHeader(line)) {
        updateAnchors(line, anchors);
        pastPageHeader = true;
        continue;
      }

      // Baris preamble sebelum header kolom (identitas laporan, nomor rekening,
      // periode, alamat, dan catatan header berulang) bukan transaksi.
      if (!pastPageHeader) {
        const last4 = accountLast4FromLine(trimmed);
        if (last4) accountLast4Candidates.add(last4);
        continue;
      }

      if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) continue;

      const fullMatch = DATE_FULL_PREFIX.exec(trimmed);
      const shortMatch = fullMatch ? null : DATE_SHORT_PREFIX.exec(trimmed);

      if (fullMatch || shortMatch) {
        let parsedDate: string | null = null;
        let prefixLength = 0;
        if (fullMatch) {
          prefixLength = fullMatch[0].length;
          parsedDate = parseFullDate(fullMatch[1] ?? '', fullMatch[2] ?? '', fullMatch[3] ?? '');
          if (!parsedDate) {
            warn(
              'invalid-date',
              `Date "${fullMatch[0]}" on page ${page.number} is not a valid calendar date; the row was skipped.`,
              page.number,
            );
          }
        } else if (shortMatch) {
          prefixLength = shortMatch[0].length;
          if (pagePeriodConflicted) {
            warn(
              'period-mismatch',
              `Date "${shortMatch[1] ?? ''}/${shortMatch[2] ?? ''}" on page ${page.number} was skipped because this page's PERIOD conflicts with the main report period; the year was not guessed.`,
              page.number,
            );
          } else {
            parsedDate = resolveShortDate(
              shortMatch[1] ?? '',
              shortMatch[2] ?? '',
              pagePeriod,
              page.number,
              warn,
            );
          }
        }

        if (!parsedDate) {
          finalize();
          continue;
        }

        const content = readLineContent(line, prefixLength, anchors, currency, page.number, warn);
        const label = describe(content.texts).toUpperCase();
        const hasMutation = Boolean(content.numbers.debit || content.numbers.credit);
        const isLabeledSummary =
          !hasMutation && (OPENING_LABEL.test(label) || CLOSING_LABEL.test(label));
        const isUnlabeledOpening =
          !hasMutation &&
          !content.fatal &&
          describe(content.texts) === '' &&
          content.numbers.balance !== undefined &&
          rows.length === 0 &&
          opening === undefined;
        const isSummary = isLabeledSummary || isUnlabeledOpening;

        finalize();

        if (isSummary) {
          const target = isUnlabeledOpening || OPENING_LABEL.test(label) ? 'awal' : 'akhir';
          applySummary(target, content, page.number);
          continue;
        }

        const kind: MutationKind | undefined = content.numbers.debit
          ? 'debit'
          : content.numbers.credit
            ? 'credit'
            : undefined;
        current = {
          date: parsedDate,
          descriptionParts: [...content.texts],
          ...(kind ? { kind } : {}),
          ...((content.numbers.debit ?? content.numbers.credit)
            ? { amount: content.numbers.debit ?? content.numbers.credit }
            : {}),
          ...(content.numbers.balance ? { balance: content.numbers.balance } : {}),
          pages: [page.number],
          invalid: content.fatal,
          page: page.number,
        };
        continue;
      }

      const summaryOccurrences = findSummaryOccurrences(trimmed);
      if (summaryOccurrences.length > 0 && looksLikeSummaryLine(trimmed, summaryOccurrences)) {
        finalize();
        parseSummaryLine(trimmed, summaryOccurrences, page.number);
        continue;
      }

      if (isPageFurnitureLine(page, line, pageTableTopY) && repeatedLineTexts.has(trimmed)) {
        continue;
      }

      const upper = trimmed.toUpperCase();
      if (OTHER_SUMMARY_LABEL.test(upper)) continue;

      if (current) {
        const content = readLineContent(line, null, anchors, currency, page.number, warn);
        const contributed =
          content.texts.length > 0 ||
          content.numbers.debit !== undefined ||
          content.numbers.credit !== undefined ||
          content.numbers.balance !== undefined ||
          content.fatal;
        if (!contributed) continue;

        if (!current.pages.includes(page.number)) current.pages.push(page.number);
        current.descriptionParts.push(...content.texts);
        current.invalid = current.invalid || content.fatal;

        const incomingAmount = content.numbers.debit ?? content.numbers.credit;
        const incomingKind: MutationKind | undefined = content.numbers.debit
          ? 'debit'
          : content.numbers.credit
            ? 'credit'
            : undefined;

        if (content.numbers.debit && content.numbers.credit) {
          current.invalid = true;
          warn(
            'unparsed-line',
            `Continuation line on page ${page.number} contains both a debit and a credit.`,
            page.number,
          );
        } else if (incomingAmount && incomingKind) {
          if (current.amount) {
            current.invalid = true;
            warn(
              'unparsed-line',
              `Continuation line on page ${page.number} contains an extra amount for the same transaction.`,
              page.number,
            );
          } else {
            current.amount = incomingAmount;
            current.kind = incomingKind;
          }
        }

        if (content.numbers.balance) {
          if (current.balance) {
            current.invalid = true;
            warn(
              'unparsed-line',
              `Continuation line on page ${page.number} contains an extra balance for the same transaction.`,
              page.number,
            );
          } else {
            current.balance = content.numbers.balance;
          }
        }
        continue;
      }

      const content = readLineContent(line, null, anchors, currency, page.number, warn);
      const hasNumbers =
        content.numbers.debit !== undefined ||
        content.numbers.credit !== undefined ||
        content.numbers.balance !== undefined;
      if (hasNumbers || content.fatal) {
        warn(
          'unparsed-line',
          `Row on page ${page.number} contains an amount outside any transaction and was ignored.`,
          page.number,
        );
      }
    }
  });

  finalize();

  const lastRow = rows[rows.length - 1];
  if (!closing && lastRow?.balance) {
    closing = lastRow.balance;
  }

  const hasTotals =
    totals.credit !== undefined ||
    totals.debit !== undefined ||
    totals.transactionCount !== undefined ||
    totals.creditCount !== undefined ||
    totals.debitCount !== undefined;
  const accountLast4 =
    accountLast4Candidates.size === 1 ? [...accountLast4Candidates][0] : undefined;
  const account = accountLast4 ? `${bcaAccountName(variant)} •••• ${accountLast4}` : undefined;

  return [
    {
      provider: 'BCA',
      variant,
      ...(account ? { account } : {}),
      currency,
      ...(periodInfo ? { period: periodInfo } : {}),
      ...(opening ? { openingBalance: opening } : {}),
      ...(closing ? { closingBalance: closing } : {}),
      ...(hasTotals ? { totals } : {}),
      rows,
      warnings,
    },
  ];
}
