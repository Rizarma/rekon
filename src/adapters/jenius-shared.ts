import {
  formatMoney,
  money,
  parseMoney,
  type CurrencyCode,
  type Money,
  type MutationKind,
  type Page,
  type Row,
  type Statement,
  type StatementPeriod,
  type TextLine,
  type Warning,
  type WarningCode,
} from '../model';

export type JeniusVariant = 'format-lama' | 'format-baru';

export type JeniusVariantDetection =
  | { status: 'variant'; variant: JeniusVariant }
  | { status: 'ambiguous'; variants: JeniusVariant[] };

const JENIUS_MARKER = /\bJENIUS\b/i;
const STATEMENT_TITLE = /^[ \t]*LAPORAN\s+REKENING\b/im;
const OLD_HEADER_TOKENS = ['TANGGAL', 'KETERANGAN', 'DEBIT', 'KREDIT', 'SALDO'] as const;
const NEW_HEADER_TOKENS = ['TANGGAL', 'KETERANGAN', 'NOMINAL', 'SALDO'] as const;
const EDGE_TOLERANCE = 4;
const DATE_PREFIX = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?=\s|$)/;
const SALDO_LINE = /^(Saldo\s+(?:Awal|Akhir))\s*[:=]?\s*(.+)$/i;
const PORTFOLIO_HEADING = /^Ringkasan\s+Portofolio\b/i;
const COMBINED_HEADING = /^(.+?)\s*·\s*([A-Z]{3})$/;

const IGNORED_LINE_PATTERNS: RegExp[] = [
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

interface ColumnAnchors {
  debitX?: number;
  creditX?: number;
  nominalX?: number;
  balanceX?: number;
}

type Band = 'description' | 'debit' | 'credit' | 'nominal' | 'balance' | 'unknown';

interface LineContent {
  texts: string[];
  debit?: Money;
  credit?: Money;
  nominal?: Money;
  balance?: Money;
  fatal: boolean;
}

interface BlockState {
  account: string;
  currency: CurrencyCode;
  opening?: Money;
  closing?: Money;
  rows: Row[];
  warnings: Warning[];
}

interface DraftRow {
  block: BlockState;
  date: string;
  descriptionParts: string[];
  kind?: MutationKind;
  amount?: Money;
  balance?: Money;
  pages: number[];
  invalid: boolean;
  page: number;
}

type Warn = (code: WarningCode, message: string, page?: number) => void;

function allText(pages: Page[]): string {
  return pages.map((page) => page.lines.map((line) => line.text).join('\n')).join('\n');
}

function lineTokens(line: TextLine): string[] {
  return line.text
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .map((token) => token.replace(/[:.=]+$/g, ''))
    .filter(Boolean);
}

function isOldColumnHeader(line: TextLine): boolean {
  const tokens = lineTokens(line);
  if (tokens.length !== OLD_HEADER_TOKENS.length) return false;
  return OLD_HEADER_TOKENS.every((token) => tokens.includes(token));
}

function isNewColumnHeader(line: TextLine): boolean {
  const tokens = lineTokens(line);
  if (tokens.length !== NEW_HEADER_TOKENS.length) return false;
  return NEW_HEADER_TOKENS.every((token) => tokens.includes(token));
}

function hasJeniusOldColumns(pages: Page[]): boolean {
  return pages.some((page) => page.lines.some((line) => isOldColumnHeader(line)));
}

function hasJeniusNewColumns(pages: Page[]): boolean {
  return pages.some((page) => page.lines.some((line) => isNewColumnHeader(line)));
}

/**
 * Penanda dasar laporan rekening Jenius: nama penyedia dan judul laporan.
 * Varian ditentukan dari struktur kolom tabel oleh masing-masing adapter.
 */
function isJeniusReconStatement(pages: Page[]): boolean {
  const text = allText(pages);
  return JENIUS_MARKER.test(text) && STATEMENT_TITLE.test(text);
}

export function hasJeniusOldHeader(pages: Page[]): boolean {
  return isJeniusReconStatement(pages) && hasJeniusOldColumns(pages);
}

export function hasJeniusNewHeader(pages: Page[]): boolean {
  return isJeniusReconStatement(pages) && hasJeniusNewColumns(pages);
}

/**
 * Menentukan varian dari struktur kolom: Debit/Kredit (format lama) atau
 * Nominal bertanda (format baru). Bila kedua penanda ditemukan pada satu
 * dokumen, hasilnya ambigu agar tidak ada varian yang ditebak.
 */
export function detectJeniusVariant(
  pages: Page[],
  fallback: JeniusVariant,
): JeniusVariantDetection {
  const hasOld = hasJeniusOldColumns(pages);
  const hasNew = hasJeniusNewColumns(pages);
  if (hasOld && hasNew) return { status: 'ambiguous', variants: ['format-lama', 'format-baru'] };
  if (hasNew) return { status: 'variant', variant: 'format-baru' };
  if (hasOld) return { status: 'variant', variant: 'format-lama' };
  return { status: 'variant', variant: fallback };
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

function parseJeniusPeriod(text: string): StatementPeriod | undefined {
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

function buildIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (monthDays === undefined || day > monthDays) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isLikelyAccountName(text: string): boolean {
  if (!text || text.length > 60) return false;
  if (/[\d:·]/.test(text)) return false;
  if (ACCOUNT_NAME_REJECT.test(text)) return false;
  if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(text))) return false;
  return true;
}

function updateAnchors(line: TextLine, anchors: ColumnAnchors): void {
  for (const run of line.runs) {
    const label = run.text
      .trim()
      .toUpperCase()
      .replace(/[:.=]+$/g, '');
    if (label === 'DEBIT') anchors.debitX = run.x;
    else if (label === 'KREDIT') anchors.creditX = run.x;
    else if (label === 'NOMINAL') anchors.nominalX = run.x;
    else if (label === 'SALDO') anchors.balanceX = run.x;
  }
}

function bandFor(centerX: number, anchors: ColumnAnchors, isOld: boolean): Band {
  const entries: { x: number; band: 'debit' | 'credit' | 'nominal' | 'balance' }[] = [];
  if (isOld) {
    if (
      anchors.debitX === undefined ||
      anchors.creditX === undefined ||
      anchors.balanceX === undefined
    ) {
      return 'unknown';
    }
    entries.push(
      { x: anchors.debitX, band: 'debit' },
      { x: anchors.creditX, band: 'credit' },
      { x: anchors.balanceX, band: 'balance' },
    );
  } else {
    if (anchors.nominalX === undefined || anchors.balanceX === undefined) return 'unknown';
    entries.push(
      { x: anchors.nominalX, band: 'nominal' },
      { x: anchors.balanceX, band: 'balance' },
    );
  }
  entries.sort((a, b) => a.x - b.x);
  const first = entries[0];
  if (!first) return 'unknown';
  if (centerX < first.x - EDGE_TOLERANCE) return 'description';
  let chosen: Band = first.band;
  for (const entry of entries) {
    if (centerX >= entry.x - EDGE_TOLERANCE) chosen = entry.band;
  }
  return chosen;
}

function looksLikeAmount(text: string): boolean {
  return /^[+(-]?\d[\d.,\s]*\)?-?$/.test(text);
}

function describe(parts: string[]): string {
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function parseStatementAmount(raw: string, currency: CurrencyCode): Money | null {
  const token = /[-+]?\(?\d[\d.,]*\)?-?/.exec(raw)?.[0];
  if (!token) return null;
  const parsed = parseMoney(token, currency);
  return parsed ? money(Math.abs(parsed.minor), currency) : null;
}

function readLineContent(
  line: TextLine,
  datePrefixLength: number | null,
  anchors: ColumnAnchors,
  currency: CurrencyCode,
  pageNumber: number,
  isOld: boolean,
  warn: Warn,
): LineContent {
  const texts: string[] = [];
  let debit: Money | undefined;
  let credit: Money | undefined;
  let nominal: Money | undefined;
  let balance: Money | undefined;
  let fatal = false;
  let stripPrefixPending = datePrefixLength !== null;

  const fail = (code: WarningCode, message: string): void => {
    fatal = true;
    warn(code, message, pageNumber);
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

    const centerX = run.x + run.width / 2;
    const band = bandFor(centerX, anchors, isOld);
    if (band === 'description') {
      texts.push(text);
      continue;
    }
    if (!looksLikeAmount(text)) {
      texts.push(text);
      continue;
    }
    if (band === 'unknown') {
      fail(
        'unparsed-line',
        `Nominal pada halaman ${pageNumber} berada di luar kolom mutasi yang dikenali.`,
      );
      continue;
    }

    const value = parseMoney(text, currency);
    if (!value) {
      if (band === 'balance') {
        warn(
          'invalid-amount',
          `Saldo "${text}" pada halaman ${pageNumber} tidak dapat dibaca dan diabaikan.`,
          pageNumber,
        );
      } else {
        fail('invalid-amount', `Nominal "${text}" pada halaman ${pageNumber} tidak dapat dibaca.`);
      }
      continue;
    }

    const magnitude = money(Math.abs(value.minor), currency);
    if (band === 'balance') {
      if (balance) {
        warn('unparsed-line', `Saldo ganda pada halaman ${pageNumber} diabaikan.`, pageNumber);
      } else {
        balance = magnitude;
      }
    } else if (band === 'debit' || band === 'credit') {
      if (debit || credit) {
        fail(
          'unparsed-line',
          `Satu baris halaman ${pageNumber} memuat lebih dari satu nominal debit/kredit.`,
        );
      } else if (band === 'debit') {
        debit = money(-magnitude.minor, currency);
      } else {
        credit = magnitude;
      }
    } else if (band === 'nominal') {
      if (nominal) {
        fail(
          'unparsed-line',
          `Satu baris halaman ${pageNumber} memuat lebih dari satu nominal mutasi.`,
        );
      } else {
        // Nominal bertanda: negatif mengurangi saldo (debit), positif menambah (kredit).
        nominal = value;
      }
    }
  }

  return {
    texts,
    ...(debit ? { debit } : {}),
    ...(credit ? { credit } : {}),
    ...(nominal ? { nominal } : {}),
    ...(balance ? { balance } : {}),
    fatal,
  };
}

/**
 * Mesin bersama pembaca laporan rekening Jenius untuk dua susunan:
 * - `format-lama`: blok diawali nama subrekening lalu `Mata Uang : XXX`, kolom Debit/Kredit terpisah.
 * - `format-baru`: blok diawali `Subrekening · XXX`, satu kolom Nominal bertanda.
 * Setiap kombinasi (subrekening × mata uang) menjadi Statement sendiri, dalam urutan
 * kemunculan pertama. Ringkasan portofolio dan saldo kartu tertaut diabaikan.
 */
export function parseJenius(pages: Page[], variant: JeniusVariant): Statement[] {
  const isOld = variant === 'format-lama';
  if (!isJeniusReconStatement(pages)) return [];
  const detection = detectJeniusVariant(pages, variant);
  if (detection.status !== 'variant' || detection.variant !== variant) return [];
  const hasColumnHeader = pages.some((page) =>
    page.lines.some((line) => (isOld ? isOldColumnHeader(line) : isNewColumnHeader(line))),
  );
  if (!hasColumnHeader) return [];

  const periodInfo = parseJeniusPeriod(allText(pages));
  const blocks = new Map<string, BlockState>();
  const order: BlockState[] = [];
  const looseWarnings: Warning[] = [];
  let anchors: ColumnAnchors = {};
  let currentBlock: BlockState | null = null;
  let currentDraft: DraftRow | null = null;
  let inSummary = false;

  const makeWarn =
    (target: BlockState | null): Warn =>
    (code, message, page) => {
      const warning: Warning =
        page === undefined
          ? { code, message, severity: 'warning' }
          : { code, message, severity: 'warning', page };
      if (target) target.warnings.push(warning);
      else looseWarnings.push(warning);
    };

  const finalize = (): void => {
    const draft = currentDraft;
    if (!draft) return;
    currentDraft = null;
    if (draft.invalid) return;
    if (!draft.kind || !draft.amount) {
      const label = describe(draft.descriptionParts) || 'tanpa keterangan';
      makeWarn(draft.block)(
        'missing-amount',
        `Transaksi "${label}" pada halaman ${draft.page} tidak memiliki nominal yang dapat dibaca; baris dilewati.`,
        draft.page,
      );
      return;
    }
    draft.block.rows.push({
      date: draft.date,
      description: describe(draft.descriptionParts),
      kind: draft.kind,
      amount: draft.amount,
      ...(draft.balance ? { balance: draft.balance } : {}),
      pages: [...draft.pages].sort((a, b) => a - b),
    });
  };

  const switchBlock = (account: string, currency: CurrencyCode): void => {
    const key = `${account}\u0000${currency}`;
    let block = blocks.get(key);
    if (!block) {
      if (currentBlock) finalize();
      block = { account, currency, rows: [], warnings: [] };
      blocks.set(key, block);
      order.push(block);
    } else if (currentBlock && currentBlock !== block) {
      finalize();
    }
    currentBlock = block;
    anchors = {};
  };

  const assignBalance = (
    block: BlockState,
    field: 'opening' | 'closing',
    value: Money,
    pageNumber: number,
  ): void => {
    const existing = block[field];
    if (existing) {
      if (existing.minor !== value.minor || existing.currency !== value.currency) {
        const name = field === 'opening' ? 'awal' : 'akhir';
        makeWarn(block)(
          'balance-mismatch',
          `Saldo ${name} pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari yang sudah tercatat (${formatMoney(existing)}); nilai pertama dipakai.`,
          pageNumber,
        );
      }
      return;
    }
    block[field] = value;
  };

  const kindOf = (content: LineContent): MutationKind | undefined => {
    if (content.debit) return 'debit';
    if (content.credit) return 'credit';
    if (content.nominal) return content.nominal.minor < 0 ? 'debit' : 'credit';
    return undefined;
  };

  pages.forEach((page) => {
    const lines = page.lines;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!line) continue;
      const trimmed = line.text.replace(/\s+/g, ' ').trim();
      if (!trimmed) continue;

      if (PORTFOLIO_HEADING.test(trimmed)) {
        finalize();
        inSummary = true;
        continue;
      }

      if (isOld) {
        let nextIndex = index + 1;
        while (nextIndex < lines.length && !(lines[nextIndex]?.text.trim() ?? '')) {
          nextIndex += 1;
        }
        const nextTrimmed = lines[nextIndex]?.text.replace(/\s+/g, ' ').trim() ?? '';
        const currencyMatch = /^Mata\s+Uang\s*[:=]\s*([A-Z]{3})$/i.exec(nextTrimmed);
        if (currencyMatch && isLikelyAccountName(trimmed)) {
          switchBlock(trimmed, (currencyMatch[1] ?? '').toUpperCase());
          inSummary = false;
          index = nextIndex;
          continue;
        }
      } else {
        const combined = COMBINED_HEADING.exec(trimmed);
        const account = combined?.[1]?.trim() ?? '';
        if (combined && isLikelyAccountName(account)) {
          switchBlock(account, (combined[2] ?? '').toUpperCase());
          inSummary = false;
          continue;
        }
      }

      if (inSummary) continue;

      if (isOld ? isOldColumnHeader(line) : isNewColumnHeader(line)) {
        updateAnchors(line, anchors);
        continue;
      }

      if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) continue;

      const saldoMatch = SALDO_LINE.exec(trimmed);
      if (saldoMatch) {
        finalize();
        if (!currentBlock) continue;
        const label = saldoMatch[1] ?? '';
        const rawValue = (saldoMatch[2] ?? '').trim();
        const amount = parseStatementAmount(rawValue, currentBlock.currency);
        if (!amount) {
          makeWarn(currentBlock)(
            'invalid-amount',
            `Nilai "${label}" pada halaman ${page.number} tidak dapat dibaca: "${rawValue}".`,
            page.number,
          );
          continue;
        }
        if (/awal/i.test(label)) assignBalance(currentBlock, 'opening', amount, page.number);
        else assignBalance(currentBlock, 'closing', amount, page.number);
        continue;
      }

      const dateMatch = DATE_PREFIX.exec(trimmed);
      if (dateMatch) {
        finalize();
        if (!currentBlock) {
          makeWarn(null)(
            'unparsed-line',
            `Baris bertanggal pada halaman ${page.number} berada di luar blok rekening dan diabaikan.`,
            page.number,
          );
          continue;
        }
        const parsedDate = buildIsoDate(
          Number(dateMatch[3]),
          Number(dateMatch[2]),
          Number(dateMatch[1]),
        );
        if (!parsedDate) {
          makeWarn(currentBlock)(
            'invalid-date',
            `Tanggal "${dateMatch[0]}" pada halaman ${page.number} bukan tanggal kalender yang valid; baris dilewati.`,
            page.number,
          );
          continue;
        }
        const content = readLineContent(
          line,
          dateMatch[0].length,
          anchors,
          currentBlock.currency,
          page.number,
          isOld,
          makeWarn(currentBlock),
        );
        const kind = kindOf(content);
        const amount = content.debit ?? content.credit ?? content.nominal;
        currentDraft = {
          block: currentBlock,
          date: parsedDate,
          descriptionParts: [...content.texts],
          ...(kind ? { kind } : {}),
          ...(amount ? { amount } : {}),
          ...(content.balance ? { balance: content.balance } : {}),
          pages: [page.number],
          invalid: content.fatal,
          page: page.number,
        };
        continue;
      }

      if (currentDraft) {
        const draft = currentDraft;
        const content = readLineContent(
          line,
          null,
          anchors,
          draft.block.currency,
          page.number,
          isOld,
          makeWarn(draft.block),
        );
        const contributed =
          content.texts.length > 0 ||
          content.debit !== undefined ||
          content.credit !== undefined ||
          content.nominal !== undefined ||
          content.balance !== undefined ||
          content.fatal;
        if (!contributed) continue;

        if (!draft.pages.includes(page.number)) draft.pages.push(page.number);
        draft.descriptionParts.push(...content.texts);
        draft.invalid = draft.invalid || content.fatal;

        const incomingKind = kindOf(content);
        const incomingAmount = content.debit ?? content.credit ?? content.nominal;
        const multipleChannels =
          Boolean(content.debit && content.credit) ||
          Boolean(content.debit && content.nominal) ||
          Boolean(content.credit && content.nominal);
        if (multipleChannels) {
          draft.invalid = true;
          makeWarn(draft.block)(
            'unparsed-line',
            `Baris lanjutan halaman ${page.number} memuat lebih dari satu nominal mutasi.`,
            page.number,
          );
        } else if (incomingAmount && incomingKind) {
          if (draft.amount) {
            draft.invalid = true;
            makeWarn(draft.block)(
              'unparsed-line',
              `Baris lanjutan halaman ${page.number} memuat nominal tambahan untuk transaksi yang sama.`,
              page.number,
            );
          } else {
            draft.amount = incomingAmount;
            draft.kind = incomingKind;
          }
        }
        if (content.balance) {
          if (draft.balance) {
            draft.invalid = true;
            makeWarn(draft.block)(
              'unparsed-line',
              `Baris lanjutan halaman ${page.number} memuat saldo tambahan untuk transaksi yang sama.`,
              page.number,
            );
          } else {
            draft.balance = content.balance;
          }
        }
        continue;
      }

      if (currentBlock) {
        const stray = readLineContent(
          line,
          null,
          anchors,
          currentBlock.currency,
          page.number,
          isOld,
          makeWarn(currentBlock),
        );
        const hasStrayNumbers =
          stray.debit !== undefined ||
          stray.credit !== undefined ||
          stray.nominal !== undefined ||
          stray.balance !== undefined;
        if (hasStrayNumbers || stray.fatal) {
          makeWarn(currentBlock)(
            'unparsed-line',
            `Baris pada halaman ${page.number} memuat nominal di luar transaksi dan diabaikan.`,
            page.number,
          );
        }
      }
    }
  });
  finalize();

  const statements: Statement[] = order.map((block) => {
    const lastRow = block.rows[block.rows.length - 1];
    const closing = block.closing ?? lastRow?.balance;
    return {
      provider: 'Jenius',
      variant,
      currency: block.currency,
      account: block.account,
      ...(periodInfo ? { period: periodInfo } : {}),
      ...(block.opening ? { openingBalance: block.opening } : {}),
      ...(closing ? { closingBalance: closing } : {}),
      rows: block.rows,
      warnings: block.warnings,
    };
  });

  if (statements.length === 0) {
    return [
      {
        provider: 'Jenius',
        variant,
        currency: 'IDR',
        ...(periodInfo ? { period: periodInfo } : {}),
        rows: [],
        warnings: looseWarnings,
      },
    ];
  }
  if (looseWarnings.length > 0) statements[0]?.warnings.unshift(...looseWarnings);
  return statements;
}
