import {
  formatMoney,
  money,
  parseMoney,
  type CurrencyCode,
  type Money,
  type MutationEntryType,
  type MutationKind,
  type Page,
  type Row,
  type Statement,
  type StatementPeriod,
  type StatementTotals,
  type TextLine,
  type Warning,
  type WarningCode,
} from '../model';

const BANK_MARKER = /\bSEABANK\b/i;
const STATEMENT_TITLE =
  /^\s*(?:LAPORAN\s+REKENING(?:\s+(?:TABUNGAN|KORAN))?|REKENING\s+(?:TABUNGAN|KORAN)|E-STATEMENT(?:\s+REKENING)?)\b/im;
const DATE_FULL_PREFIX = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?=\s|$)/;
const DATE_SHORT_PREFIX = /^(\d{1,2})\/(\d{1,2})(?=\s|$)/;
const OPENING_LABEL = /^SALDO\s+AWAL\b/i;
const CLOSING_LABEL = /^SALDO\s+AKHIR\b/i;

const HEADER_TOKENS = new Set(['TANGGAL', 'KETERANGAN', 'KELUAR', 'MASUK', 'SALDO', 'IDR', 'RP']);
const REQUIRED_HEADER_TOKENS = ['TANGGAL', 'KETERANGAN', 'KELUAR', 'MASUK', 'SALDO'];
const EDGE_TOLERANCE = 4;

const IGNORED_LINE_PATTERNS: RegExp[] = [
  /^PT\s+BANK\s+SEABANK\b/i,
  /^BANK\s+SEABANK\b/i,
  /^LAPORAN\s+REKENING\b/i,
  /^REKENING\s+(?:TABUNGAN|KORAN)\b/i,
  /^E-STATEMENT\b/i,
  /^NO\.?\s*REKENING\b/i,
  /^NOMOR\s+REKENING\b/i,
  /^(NAMA|PERIODE|MATA\s+UANG|CABANG|ALAMAT|DICETAK|TANGGAL\s+CETAK|LEMBAR)\b/i,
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

const ENTRY_TYPE_RULES: { type: MutationEntryType; pattern: RegExp }[] = [
  { type: 'tax', pattern: /\b(PAJAK|PPh|PPN|TAX)\b/i },
  { type: 'interest', pattern: /\b(BUNGA|JASA\s+GIRO|INTEREST)\b/i },
  {
    type: 'payment',
    pattern: /\b(PEMBAYARAN|PEMBELIAN|BAYAR|TAGIHAN|BELANJA|PURCHASE|PAYMENT|QRIS)\b/i,
  },
  { type: 'transfer', pattern: /\b(TRANSFER|TRSF|TRF|BI-?FAST|RTGS|SKN|KIRIMAN)\b/i },
];

interface ColumnAnchors {
  keluarX?: number;
  masukX?: number;
  saldoX?: number;
}

type MoneyBand = 'keluar' | 'masuk' | 'saldo';
type Band = MoneyBand | 'description' | 'unknown';

interface ParsedNumbers {
  keluar?: Money;
  masuk?: Money;
  saldo?: Money;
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
  raw: string;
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
    label: 'Total masuk',
    regex: /\bTOTAL\s+(?:MUTASI\s+)?(?:MASUK|KREDIT)\b/gi,
  },
  {
    field: 'debit',
    label: 'Total keluar',
    regex: /\bTOTAL\s+(?:MUTASI\s+)?(?:KELUAR|DEBIT)\b/gi,
  },
  {
    field: 'count',
    label: 'Jumlah transaksi',
    regex: /\b(?:JUMLAH|TOTAL)\s+TRANSAKSI\b/gi,
  },
];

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

function detectCurrency(text: string): CurrencyCode {
  const match = /MATA\s+UANG\s*[:-]?\s*([A-Z]{3})\b/i.exec(text);
  return match?.[1]?.toUpperCase() ?? 'IDR';
}

function headerLabelOf(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[:.=]+$/g, '')
    .trim();
}

function headerLabelsOf(line: TextLine): string[] {
  return line.runs.map((run) => headerLabelOf(run.text)).filter(Boolean);
}

function isColumnHeader(line: TextLine): boolean {
  const text = line.text.trim();
  if (!text || /\d/.test(text)) return false;
  const labels = headerLabelsOf(line);
  if (!REQUIRED_HEADER_TOKENS.every((token) => labels.includes(token))) return false;
  return labels.every((label) => HEADER_TOKENS.has(label));
}

function updateAnchors(line: TextLine, anchors: ColumnAnchors): void {
  for (const run of line.runs) {
    const label = headerLabelOf(run.text);
    if (label === 'KELUAR') anchors.keluarX = run.x;
    else if (label === 'MASUK') anchors.masukX = run.x;
    else if (label === 'SALDO') anchors.saldoX = run.x;
  }
}

/**
 * Kolom angka dicetak rata kanan. Batas antarkolom ditentukan dari tepi kanan
 * angka terhadap awal kolom berikutnya agar angka panjang tetap di kolomnya.
 */
function bandFor(rightEdge: number, anchors: ColumnAnchors): Band {
  if (
    anchors.keluarX === undefined ||
    anchors.masukX === undefined ||
    anchors.saldoX === undefined
  ) {
    return 'unknown';
  }
  const bands: { x: number; band: MoneyBand }[] = [
    { x: anchors.keluarX, band: 'keluar' },
    { x: anchors.masukX, band: 'masuk' },
    { x: anchors.saldoX, band: 'saldo' },
  ];
  bands.sort((a, b) => a.x - b.x);
  const first = bands[0];
  if (!first) return 'unknown';
  if (rightEdge < first.x - EDGE_TOLERANCE) return 'description';
  let chosen: MoneyBand = first.band;
  for (const entry of bands) {
    if (rightEdge >= entry.x - EDGE_TOLERANCE) chosen = entry.band;
  }
  return chosen;
}

function looksLikeAmount(text: string): boolean {
  return /^[+(-]?\d[\d.,\s]*\)?-?$/.test(text);
}

function readLineContent(
  line: TextLine,
  datePrefixLength: number | null,
  anchors: ColumnAnchors,
  currency: CurrencyCode,
  pageNumber: number,
  warn: Warn,
): LineContent {
  const texts: string[] = [];
  const numbers: ParsedNumbers = {};
  let fatal = false;
  let stripPrefixPending = datePrefixLength !== null;

  const setBalance = (magnitude: Money): void => {
    if (numbers.saldo) {
      warn('unparsed-line', `Saldo ganda pada halaman ${pageNumber} diabaikan.`, pageNumber);
      return;
    }
    numbers.saldo = magnitude;
  };

  const setMutation = (band: MoneyBand, magnitude: Money): void => {
    if (numbers.keluar || numbers.masuk) {
      fatal = true;
      warn(
        'unparsed-line',
        `Satu baris halaman ${pageNumber} memuat lebih dari satu nominal keluar/masuk.`,
        pageNumber,
      );
      return;
    }
    if (band === 'keluar') numbers.keluar = money(-magnitude.minor, currency);
    else numbers.masuk = magnitude;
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

    const band = bandFor(run.x + run.width, anchors);
    if (!looksLikeAmount(text) || band === 'description') {
      texts.push(text);
      continue;
    }
    if (band === 'unknown') {
      fatal = true;
      warn(
        'unparsed-line',
        `Nominal pada halaman ${pageNumber} berada di luar kolom mutasi yang dikenali.`,
        pageNumber,
      );
      continue;
    }

    const value = parseMoney(text, currency);
    if (!value) {
      if (band === 'saldo') {
        warn(
          'invalid-amount',
          `Saldo "${text}" pada halaman ${pageNumber} tidak dapat dibaca dan diabaikan.`,
          pageNumber,
        );
      } else {
        fatal = true;
        warn(
          'invalid-amount',
          `Nominal "${text}" pada halaman ${pageNumber} tidak dapat dibaca.`,
          pageNumber,
        );
      }
      continue;
    }

    const magnitude = money(Math.abs(value.minor), currency);
    if (band === 'saldo') setBalance(magnitude);
    else setMutation(band, magnitude);
  }

  return { texts, numbers, fatal };
}

function describe(parts: string[]): string {
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function classifyEntryType(description: string): MutationEntryType {
  for (const rule of ENTRY_TYPE_RULES) {
    if (rule.pattern.test(description)) return rule.type;
  }
  return 'other';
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

function parsePeriodText(raw: string): MonthYear[] {
  const text = raw.trim();
  const numeric =
    /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\s*(?:-|s\.?d\.?|sampai|hingga)\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i.exec(
      text,
    );
  if (numeric) {
    const yearStart = parseYearToken(numeric[3] ?? '');
    const yearEnd = parseYearToken(numeric[6] ?? '');
    const monthStart = Number(numeric[2]);
    const monthEnd = Number(numeric[5]);
    if (yearStart !== null && yearEnd !== null) {
      const months = monthsBetween(
        { year: yearStart, month: monthStart },
        { year: yearEnd, month: monthEnd },
      );
      if (months) return months;
    }
  }
  const named =
    /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*(?:-|s\.?d\.?|sampai|hingga)\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i.exec(
      text,
    );
  if (named) {
    const yearStart = parseYearToken(named[3] ?? '');
    const yearEnd = parseYearToken(named[6] ?? '');
    const monthStart = monthNumber(named[2] ?? '');
    const monthEnd = monthNumber(named[5] ?? '');
    if (yearStart !== null && yearEnd !== null && monthStart !== null && monthEnd !== null) {
      const months = monthsBetween(
        { year: yearStart, month: monthStart },
        { year: yearEnd, month: monthEnd },
      );
      if (months) return months;
    }
  }
  const single = /([A-Za-z]+)\s+(\d{4})/.exec(text);
  if (single) {
    const month = monthNumber(single[1] ?? '');
    const year = parseYearToken(single[2] ?? '');
    if (month !== null && year !== null) return [{ year, month }];
  }
  return [];
}

function parsePeriod(text: string): PeriodContext | null {
  for (const line of text.split('\n')) {
    const match = /\bPERIODE\s*[:=]\s*(.+)$/i.exec(line);
    if (!match) continue;
    const raw = (match[1] ?? '').trim();
    if (!raw) continue;
    return { raw, months: parsePeriodText(raw) };
  }
  return null;
}

function resolveShortDate(
  dayText: string,
  monthText: string,
  periodMonths: MonthYear[],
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
      `Tanggal "${shown}" pada halaman ${pageNumber} bukan tanggal kalender yang valid; baris dilewati.`,
      pageNumber,
    );
    return null;
  }

  if (periodMonths.length === 0) {
    warn(
      'period-missing',
      `Tahun untuk tanggal "${shown}" pada halaman ${pageNumber} tidak dapat ditentukan (PERIODE tidak ditemukan atau tidak terbaca); baris dilewati tanpa menebak.`,
      pageNumber,
    );
    return null;
  }

  let year: number | null = null;
  if (periodMonths.length === 1) {
    const single = periodMonths[0];
    if (!single) return null;
    if (month === single.month) year = single.year;
    else if (single.month === 12 && month === 1) year = single.year + 1;
    else if (single.month === 1 && month === 12) year = single.year - 1;
  } else {
    const matches = periodMonths.filter((entry) => entry.month === month);
    if (matches.length === 1) year = matches[0]?.year ?? null;
  }

  if (year === null) {
    warn(
      'invalid-date',
      `Tahun untuk tanggal "${shown}" pada halaman ${pageNumber} tidak dapat dipastikan dari periode laporan; baris dilewati tanpa menebak.`,
      pageNumber,
    );
    return null;
  }

  const iso = buildIsoDate(year, month, day);
  if (!iso) {
    warn(
      'invalid-date',
      `Tanggal "${shown}" pada halaman ${pageNumber} bukan tanggal kalender yang valid; baris dilewati.`,
      pageNumber,
    );
    return null;
  }
  return iso;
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

function looksLikeSummaryLine(trimmed: string, occurrences: SummaryOccurrence[]): boolean {
  const first = occurrences[0];
  if (!first) return false;
  const prefix = trimmed.slice(0, first.start).trim();
  if (prefix && !/^[\s:;•*=-]+$/.test(prefix)) return false;
  return /\d/.test(trimmed.slice(first.end));
}

function isPageFurnitureLine(page: Page, line: TextLine, tableTopY: number | undefined): boolean {
  // Area header di atas header kolom tabel, atau area footer di bagian bawah halaman.
  if (tableTopY !== undefined && line.y > tableTopY) return true;
  return line.y < page.height * 0.12;
}

function findRepeatedLineTexts(pages: Page[]): Set<string> {
  const pagesByText = new Map<string, Set<number>>();
  pages.forEach((page, pageIndex) => {
    const headerLines = page.lines.filter((line) => isColumnHeader(line));
    const tableTopY =
      headerLines.length > 0 ? Math.max(...headerLines.map((line) => line.y)) : undefined;
    for (const line of page.lines) {
      // Hanya teks header/footer halaman yang boleh dianggap berulang; baris di dalam
      // tubuh tabel (mis. lanjutan keterangan "A/N ...") tidak boleh ikut dibuang.
      if (!isPageFurnitureLine(page, line, tableTopY)) continue;
      const normalized = line.text.replace(/\s+/g, ' ').trim();
      if (!normalized) continue;
      if (DATE_FULL_PREFIX.test(normalized) || DATE_SHORT_PREFIX.test(normalized)) continue;
      let pageSet = pagesByText.get(normalized);
      if (!pageSet) {
        pageSet = new Set<number>();
        pagesByText.set(normalized, pageSet);
      }
      pageSet.add(pageIndex);
    }
  });
  const repeated = new Set<string>();
  for (const [text, pageSet] of pagesByText) {
    if (pageSet.size >= 2) repeated.add(text);
  }
  return repeated;
}

/**
 * Deteksi SeaBank dari isi: penanda bank, judul laporan, dan header tabel
 * berkolom Keluar/Masuk/Saldo. Tidak bergantung pada nama berkas.
 */
export function isSeaBankStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (!BANK_MARKER.test(text)) return false;
  if (!STATEMENT_TITLE.test(text)) return false;
  return pages.some((page) => page.lines.some((line) => isColumnHeader(line)));
}

export type SeaBankVariantDetection =
  { status: 'variant'; variant: string } | { status: 'ambiguous'; variants: string[] };

/**
 * Menentukan varian SeaBank dari judul di area atas tabel. Judul varian yang
 * bertentangan pada satu berkas dianggap ambigu agar tidak ada varian yang ditebak.
 */
export function detectSeaBankVariant(pages: Page[]): SeaBankVariantDetection {
  const found = new Set<string>();
  for (const page of pages) {
    const headerLines = page.lines.filter((line) => isColumnHeader(line));
    if (headerLines.length === 0) continue;
    const tableTop = Math.max(...headerLines.map((line) => line.y));
    for (const line of page.lines) {
      if (line.y <= tableTop) continue;
      const trimmed = line.text.trim();
      if (!trimmed) continue;
      if (
        /^\s*(?:LAPORAN\s+)?REKENING\s+TABUNGAN\b/i.test(trimmed) ||
        /^\s*E-STATEMENT\b/i.test(trimmed)
      ) {
        found.add('rekening-tabungan');
      }
      if (/^\s*(?:LAPORAN\s+)?REKENING\s+KORAN\b/i.test(trimmed)) found.add('rekening-koran');
    }
  }
  const variants = [...found].sort();
  if (variants.length > 1) return { status: 'ambiguous', variants };
  return { status: 'variant', variant: variants[0] ?? 'rekening-tabungan' };
}

/**
 * Membaca laporan rekening SeaBank berformat teks. Arah mutasi ditentukan dari
 * posisi kolom Keluar (debit) dan Masuk (kredit) pada header tabel, bukan dari
 * urutan teks. Header berulang, keterangan multibaris lintas halaman, saldo
 * berjalan, ringkasan footer, dan jenis mutasi (transfer, pembayaran, bunga,
 * pajak) dikenali tanpa menebak angka atau tahun.
 */
export function parseSeaBank(pages: Page[]): Statement[] {
  if (!isSeaBankStatement(pages)) return [];
  const detection = detectSeaBankVariant(pages);
  if (detection.status === 'ambiguous') return [];

  const text = allText(pages);
  const currency = detectCurrency(text);
  const period = parsePeriod(text);
  const periodMonths = period?.months ?? [];
  const periodInfo: StatementPeriod | undefined =
    period && period.months.length > 0
      ? {
          months: period.months.map(
            (entry) =>
              `${String(entry.year).padStart(4, '0')}-${String(entry.month).padStart(2, '0')}`,
          ),
          raw: period.raw,
        }
      : undefined;
  const repeatedLineTexts = findRepeatedLineTexts(pages);
  const warnings: Warning[] = [];
  const rows: Row[] = [];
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

  const finalize = (): void => {
    if (!current) return;
    const draft = current;
    current = null;
    if (draft.invalid) return;
    if (!draft.kind || !draft.amount) {
      const label = describe(draft.descriptionParts) || 'tanpa keterangan';
      warn(
        'missing-amount',
        `Transaksi "${label}" pada halaman ${draft.page} tidak memiliki nominal yang dapat dibaca; baris dilewati.`,
        draft.page,
      );
      return;
    }
    const description = describe(draft.descriptionParts);
    rows.push({
      date: draft.date,
      description,
      kind: draft.kind,
      entryType: classifyEntryType(description),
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
          `Saldo awal pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari yang sudah tercatat (${formatMoney(opening)}); nilai pertama dipakai.`,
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
          `Saldo akhir pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari yang sudah tercatat (${formatMoney(closing)}); nilai pertama dipakai.`,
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
        const name = field === 'credit' ? 'masuk' : 'keluar';
        warn(
          'total-mismatch',
          `Total mutasi ${name} pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari ringkasan sebelumnya (${formatMoney(existing)}); nilai pertama dipakai.`,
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
          `Jumlah transaksi pada halaman ${pageNumber} (${value}) berbeda dari ringkasan sebelumnya (${totals.transactionCount}); nilai pertama dipakai.`,
          pageNumber,
        );
      }
      return;
    }
    totals.transactionCount = value;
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
            `Jumlah transaksi pada halaman ${pageNumber} tidak ditemukan pada ringkasan.`,
            pageNumber,
          );
          continue;
        }
        const digits = token.replace(/[.,]/g, '');
        const count = Number(digits);
        if (!/^\d+$/.test(digits) || !Number.isSafeInteger(count)) {
          warn(
            'invalid-amount',
            `Jumlah transaksi pada halaman ${pageNumber} tidak dapat dibaca: "${token}".`,
            pageNumber,
          );
          continue;
        }
        assignCount(count, pageNumber);
        continue;
      }

      const tokenMatch = /[-+]?\(?\d[\d.,]*\)?-?/.exec(segment);
      const token = tokenMatch?.[0];
      if (!token) {
        warn(
          'missing-amount',
          `Nilai ringkasan "${occurrence.label}" pada halaman ${pageNumber} tidak ditemukan.`,
          pageNumber,
        );
        continue;
      }
      const parsed = parseMoney(token, currency);
      if (!parsed) {
        warn(
          'invalid-amount',
          `Nilai ringkasan "${occurrence.label}" pada halaman ${pageNumber} tidak dapat dibaca: "${token}".`,
          pageNumber,
        );
        continue;
      }
      if (occurrence.field === 'opening') assignOpening(parsed, pageNumber);
      else if (occurrence.field === 'closing') assignClosing(parsed, pageNumber);
      else
        assignTotal(occurrence.field, money(Math.abs(parsed.minor), parsed.currency), pageNumber);
    }
  };

  pages.forEach((page) => {
    const pageHasColumnHeader = page.lines.some((line) => isColumnHeader(line));
    let pastPageHeader = !pageHasColumnHeader;
    for (const line of page.lines) {
      const trimmed = line.text.replace(/\s+/g, ' ').trim();
      if (!trimmed) continue;

      if (isColumnHeader(line)) {
        updateAnchors(line, anchors);
        pastPageHeader = true;
        continue;
      }

      // Preamble sebelum header tabel (identitas laporan, periode, catatan header berulang) bukan transaksi.
      if (!pastPageHeader) continue;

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
              `Tanggal "${fullMatch[0]}" pada halaman ${page.number} bukan tanggal kalender yang valid; baris dilewati.`,
              page.number,
            );
          }
        } else if (shortMatch) {
          prefixLength = shortMatch[0].length;
          parsedDate = resolveShortDate(
            shortMatch[1] ?? '',
            shortMatch[2] ?? '',
            periodMonths,
            page.number,
            warn,
          );
        }

        if (!parsedDate) {
          finalize();
          continue;
        }

        const content = readLineContent(line, prefixLength, anchors, currency, page.number, warn);
        const label = describe(content.texts).toUpperCase();
        const hasMutation = Boolean(content.numbers.keluar || content.numbers.masuk);
        const isLabeledSummary =
          !hasMutation && (OPENING_LABEL.test(label) || CLOSING_LABEL.test(label));

        finalize();

        if (isLabeledSummary) {
          if (content.fatal) continue;
          if (content.numbers.saldo) {
            if (OPENING_LABEL.test(label)) assignOpening(content.numbers.saldo, page.number);
            else assignClosing(content.numbers.saldo, page.number);
          } else {
            warn(
              'missing-amount',
              `Saldo pada baris "${label}" halaman ${page.number} tidak dapat dibaca.`,
              page.number,
            );
          }
          continue;
        }

        const kind: MutationKind | undefined = content.numbers.keluar
          ? 'debit'
          : content.numbers.masuk
            ? 'credit'
            : undefined;
        const amount = content.numbers.keluar ?? content.numbers.masuk;
        current = {
          date: parsedDate,
          descriptionParts: [...content.texts],
          ...(kind ? { kind } : {}),
          ...(amount ? { amount } : {}),
          ...(content.numbers.saldo ? { balance: content.numbers.saldo } : {}),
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

      if (repeatedLineTexts.has(trimmed)) continue;

      if (current) {
        const content = readLineContent(line, null, anchors, currency, page.number, warn);
        const contributed =
          content.texts.length > 0 ||
          content.numbers.keluar !== undefined ||
          content.numbers.masuk !== undefined ||
          content.numbers.saldo !== undefined ||
          content.fatal;
        if (!contributed) continue;

        if (!current.pages.includes(page.number)) current.pages.push(page.number);
        current.descriptionParts.push(...content.texts);
        current.invalid = current.invalid || content.fatal;

        const incomingAmount = content.numbers.keluar ?? content.numbers.masuk;
        const incomingKind: MutationKind | undefined = content.numbers.keluar
          ? 'debit'
          : content.numbers.masuk
            ? 'credit'
            : undefined;

        if (content.numbers.keluar && content.numbers.masuk) {
          current.invalid = true;
          warn(
            'unparsed-line',
            `Baris lanjutan halaman ${page.number} memuat keluar dan masuk sekaligus.`,
            page.number,
          );
        } else if (incomingAmount && incomingKind) {
          if (current.amount) {
            current.invalid = true;
            warn(
              'unparsed-line',
              `Baris lanjutan halaman ${page.number} memuat nominal tambahan untuk transaksi yang sama.`,
              page.number,
            );
          } else {
            current.amount = incomingAmount;
            current.kind = incomingKind;
          }
        }

        if (content.numbers.saldo) {
          if (current.balance) {
            current.invalid = true;
            warn(
              'unparsed-line',
              `Baris lanjutan halaman ${page.number} memuat saldo tambahan untuk transaksi yang sama.`,
              page.number,
            );
          } else {
            current.balance = content.numbers.saldo;
          }
        }
        continue;
      }

      const stray = readLineContent(line, null, anchors, currency, page.number, warn);
      const hasStrayNumbers =
        stray.numbers.keluar !== undefined ||
        stray.numbers.masuk !== undefined ||
        stray.numbers.saldo !== undefined;
      if (hasStrayNumbers || stray.fatal) {
        warn(
          'unparsed-line',
          `Baris pada halaman ${page.number} memuat nominal di luar transaksi dan diabaikan.`,
          page.number,
        );
      }
    }
  });

  finalize();

  const lastRow = rows[rows.length - 1];
  if (!closing && lastRow?.balance) closing = lastRow.balance;

  const hasTotals =
    totals.credit !== undefined ||
    totals.debit !== undefined ||
    totals.transactionCount !== undefined;

  return [
    {
      provider: 'SeaBank',
      variant: detection.variant,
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
