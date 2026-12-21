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
import type { StatementAdapter } from './registry';

const GOPAY_MARKER = /\bGOPAY\b/i;
const STATEMENT_TITLE = /^[ \t]*LAPORAN\s+MUTASI\s+GOPAY\b/im;
const REQUIRED_HEADER_TOKENS = ['TANGGAL', 'JAM', 'METODE', 'KETERANGAN', 'NOMINAL'];
const HEADER_TOKEN_SET = new Set(REQUIRED_HEADER_TOKENS);
const EDGE_TOLERANCE = 4;
const COLUMN_TOLERANCE = 10;

const DATE_TOKEN = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const TIME_TOKEN = /^\d{1,2}:\d{2}(?::\d{2})?$/;
const ID_LINE = /^ID\s+Transaksi\s*[:=]\s*(.*)$/i;
const BLOCK_HEADING = /^(?:Dompet|Sumber\s+Dana|Akun)\s*[:=]\s*(.+)$/i;
const SUMMARY_LINE =
  /^(SALDO\s+AWAL|SALDO\s+AKHIR|TOTAL\s+MASUK|TOTAL\s+KELUAR|JUMLAH\s+TRANSAKSI)\s*[:=]?\s*(.+)$/i;
const PERIOD_LINE = /^[ \t]*PERIODE\b\s*[:=]?\s*([^\n]+)/im;

const IGNORED_LINE_PATTERNS: RegExp[] = [
  /^GOPAY\b/i,
  /^LAPORAN\s+MUTASI\s+GOPAY\b/i,
  /^Nama\b/i,
  /^Periode\b/i,
  /^Mata\s+Uang\b/i,
  /^Halaman\s+\d+\b/i,
  /^Dicetak\b/i,
  /^[-=_*\s]+$/,
  /\bHalaman\s+\d+\s*(?:dari|\/)\s*\d+\b/i,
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

const ENTRY_RULES: { type: MutationEntryType; pattern: RegExp }[] = [
  { type: 'tax', pattern: /\b(PAJAK|PPh|PPN|TAX)\b/i },
  { type: 'interest', pattern: /\b(BUNGA|INTEREST|JASA)\b/i },
  { type: 'topup', pattern: /\b(TOP\s*UP|TOPUP|ISI\s+SALDO|TAMBAH\s+SALDO|SETORAN|DEPOSIT)\b/i },
  {
    type: 'payment',
    pattern: /\b(PEMBAYARAN|PEMBELIAN|BAYAR|TAGIHAN|BELANJA|QRIS|PURCHASE|PAYMENT)\b/i,
  },
  { type: 'transfer', pattern: /\b(TRANSFER|KIRIM|TERIMA)\b/i },
];

type Warn = (code: WarningCode, message: string, page?: number) => void;

interface GoPayAnchors {
  dateX?: number;
  timeX?: number;
  methodX?: number;
  descriptionX?: number;
  nominalX?: number;
}

interface GoPayLineContent {
  texts: string[];
  dateText?: string;
  timeText?: string;
  methodText?: string;
  amount?: Money;
  fatal: boolean;
}

interface BlockState {
  account?: string;
  opening?: Money;
  closing?: Money;
  credit?: Money;
  debit?: Money;
  transactionCount?: number;
  rows: Row[];
  warnings: Warning[];
}

interface GoPayDraft {
  block: BlockState;
  date: string;
  time?: string;
  descriptionParts: string[];
  paymentMethod?: string;
  externalId?: string;
  nominal?: Money;
  pages: number[];
  invalid: boolean;
  page: number;
}

interface MonthYear {
  year: number;
  month: number;
}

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

function isGoPayColumnHeader(line: TextLine): boolean {
  const tokens = lineTokens(line);
  if (tokens.length !== REQUIRED_HEADER_TOKENS.length) return false;
  if (!tokens.every((token) => HEADER_TOKEN_SET.has(token))) return false;
  return REQUIRED_HEADER_TOKENS.every((token) => tokens.includes(token));
}

/**
 * Penanda laporan mutasi GoPay: penyedia GOPAY, judul LAPORAN MUTASI GOPAY, dan
 * tabel berkolom Tanggal/Jam/Metode/Keterangan/Nominal. Tidak bergantung nama berkas.
 */
export function isGoPayStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (!GOPAY_MARKER.test(text)) return false;
  if (!STATEMENT_TITLE.test(text)) return false;
  return pages.some((page) => page.lines.some((line) => isGoPayColumnHeader(line)));
}

function updateAnchors(line: TextLine, anchors: GoPayAnchors): void {
  for (const run of line.runs) {
    const label = run.text
      .trim()
      .toUpperCase()
      .replace(/[:.=]+$/g, '');
    if (label === 'TANGGAL') anchors.dateX = run.x;
    else if (label === 'JAM') anchors.timeX = run.x;
    else if (label === 'METODE') anchors.methodX = run.x;
    else if (label === 'KETERANGAN') anchors.descriptionX = run.x;
    else if (label === 'NOMINAL') anchors.nominalX = run.x;
  }
}

function looksLikeAmount(text: string): boolean {
  return /^[+(-]?\d[\d.,\s]*\)?-?$/.test(text);
}

function describe(parts: string[]): string {
  return parts.join(' ').replace(/\s+/g, ' ').trim();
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

function parseDateToken(token: string): string | null {
  const match = DATE_TOKEN.exec(token);
  if (!match) return null;
  const year = parseYearToken(match[3] ?? '');
  if (year === null) return null;
  return buildIsoDate(year, Number(match[2]), Number(match[1]));
}

function isValidTime(text: string): boolean {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] === undefined ? 0 : Number(match[3]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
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
    const monthStart = MONTH_NUMBERS[(named[2] ?? '').toUpperCase()] ?? null;
    const monthEnd = MONTH_NUMBERS[(named[5] ?? '').toUpperCase()] ?? null;
    const months =
      yearStart === null || yearEnd === null || monthStart === null || monthEnd === null
        ? null
        : monthsBetween({ year: yearStart, month: monthStart }, { year: yearEnd, month: monthEnd });
    if (months) return months;
  }
  const single = /([A-Za-z]+)\s+(\d{4})/.exec(raw);
  if (single) {
    const month = MONTH_NUMBERS[(single[1] ?? '').toUpperCase()] ?? null;
    const year = parseYearToken(single[2] ?? '');
    if (month !== null && year !== null) return [{ year, month }];
  }
  return [];
}

function parseGoPayPeriod(text: string): StatementPeriod | undefined {
  const line = PERIOD_LINE.exec(text);
  const raw = line?.[1]?.trim();
  if (!raw) return undefined;
  const months = parsePeriodRaw(raw);
  if (months.length === 0) return undefined;
  return {
    months: months.map((entry) => `${entry.year}-${String(entry.month).padStart(2, '0')}`),
    raw,
  };
}

function classifyEntry(description: string): MutationEntryType {
  for (const rule of ENTRY_RULES) {
    if (rule.pattern.test(description)) return rule.type;
  }
  return 'other';
}

/**
 * Fragmen lanjutan ID transaksi harus mirip ID: satu token tanpa spasi, hanya
 * huruf/angka/tanda hubung, dan memuat angka atau tanda hubung. Prosa biasa,
 * alamat, atau label lain tidak boleh ikut tersambung ke externalId.
 */
function isIdContinuationFragment(trimmed: string): boolean {
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 24) return false;
  if (!/^[A-Za-z0-9-]+$/.test(trimmed)) return false;
  // Fragmen ID selalu memuat angka; kata prosa pendek seperti "TOTAL" ditolak.
  return /[0-9]/.test(trimmed);
}

function readGoPayLineContent(
  line: TextLine,
  anchors: GoPayAnchors,
  currency: CurrencyCode,
  pageNumber: number,
  warn: Warn,
): GoPayLineContent {
  const texts: string[] = [];
  const methodParts: string[] = [];
  let dateText: string | undefined;
  let timeText: string | undefined;
  let amount: Money | undefined;
  let fatal = false;

  const fail = (code: WarningCode, message: string): void => {
    fatal = true;
    warn(code, message, pageNumber);
  };

  for (const run of line.runs) {
    const text = run.text.trim();
    if (!text) continue;

    if (
      DATE_TOKEN.test(text) &&
      !dateText &&
      (anchors.dateX === undefined || Math.abs(run.x - anchors.dateX) <= COLUMN_TOLERANCE)
    ) {
      dateText = text;
      continue;
    }
    if (
      TIME_TOKEN.test(text) &&
      !timeText &&
      (anchors.timeX === undefined || Math.abs(run.x - anchors.timeX) <= COLUMN_TOLERANCE)
    ) {
      timeText = text;
      continue;
    }
    if (
      anchors.methodX !== undefined &&
      anchors.descriptionX !== undefined &&
      run.x >= anchors.methodX - 8 &&
      run.x < anchors.descriptionX - 8
    ) {
      methodParts.push(text);
      continue;
    }

    const centerX = run.x + run.width / 2;
    const inNominalColumn =
      anchors.nominalX !== undefined && centerX >= anchors.nominalX - EDGE_TOLERANCE;
    if (!inNominalColumn || !looksLikeAmount(text)) {
      texts.push(text);
      continue;
    }
    const value = parseMoney(text, currency);
    if (!value) {
      fail('invalid-amount', `Nominal "${text}" pada halaman ${pageNumber} tidak dapat dibaca.`);
      continue;
    }
    if (amount) {
      fail('unparsed-line', `Satu baris halaman ${pageNumber} memuat lebih dari satu nominal.`);
      continue;
    }
    amount = value;
  }

  const methodText = methodParts.join(' ').replace(/\s+/g, ' ').trim();
  return {
    texts,
    ...(dateText ? { dateText } : {}),
    ...(timeText ? { timeText } : {}),
    ...(methodText ? { methodText } : {}),
    ...(amount ? { amount } : {}),
    fatal,
  };
}

/**
 * Membaca laporan mutasi GoPay berformat teks. Setiap blok dompet (`GoPay Saldo`,
 * `GoPay Tabungan`) menjadi Statement sendiri. Tanggal, jam, metode pembayaran,
 * deskripsi, dan nominal bertanda dibaca dari kolom terpisah; ID transaksi yang
 * terpotong lintas baris maupun lintas halaman disambung kembali tanpa spasi.
 * Ringkasan footer (saldo awal/akhir, total masuk/keluar, jumlah transaksi)
 * dipakai untuk validasi, bukan sebagai transaksi.
 */
export function parseGoPay(pages: Page[]): Statement[] {
  if (!isGoPayStatement(pages)) return [];

  const text = allText(pages);
  const currencyMatch = /\bMata\s+Uang\s*[:=]\s*([A-Z]{3})\b/i.exec(text);
  const currency = (currencyMatch?.[1] ?? 'IDR').toUpperCase();
  const periodInfo = parseGoPayPeriod(text);

  const blocks = new Map<string, BlockState>();
  const order: BlockState[] = [];
  const looseWarnings: Warning[] = [];
  let anchors: GoPayAnchors = {};
  let currentBlock: BlockState | null = null;
  let currentDraft: GoPayDraft | null = null;
  let expectingIdContinuation = false;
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
    expectingIdContinuation = false;
    if (draft.invalid) return;
    if (!draft.nominal) {
      const label = describe(draft.descriptionParts) || 'tanpa keterangan';
      makeWarn(draft.block)(
        'missing-amount',
        `Transaksi "${label}" pada halaman ${draft.page} tidak memiliki nominal yang dapat dibaca; baris dilewati.`,
        draft.page,
      );
      return;
    }
    const description = describe(draft.descriptionParts);
    const kind: MutationKind = draft.nominal.minor < 0 ? 'debit' : 'credit';
    draft.block.rows.push({
      date: draft.date,
      ...(draft.time ? { time: draft.time } : {}),
      description,
      kind,
      entryType: classifyEntry(description),
      ...(draft.paymentMethod ? { paymentMethod: draft.paymentMethod } : {}),
      ...(draft.externalId ? { externalId: draft.externalId } : {}),
      amount: draft.nominal,
      pages: [...draft.pages].sort((a, b) => a - b),
    });
  };

  const switchBlock = (account: string | undefined): void => {
    const key = account ?? '__default__';
    const existing = blocks.get(key);
    const sameBlock = existing !== undefined && currentBlock === existing;
    let block = existing;
    if (!block) {
      finalize();
      block = { ...(account ? { account } : {}), rows: [], warnings: [] };
      blocks.set(key, block);
      order.push(block);
    } else if (currentBlock && currentBlock !== block) {
      finalize();
    }
    currentBlock = block;
    anchors = {};
    // Heading blok berulang untuk blok yang sama (mis. di halaman baru) tidak boleh
    // memutus pemulihan ID yang masih berlanjut lintas halaman.
    if (!sameBlock) expectingIdContinuation = false;
    inSummary = false;
  };

  const assignOpening = (block: BlockState, value: Money, pageNumber: number): void => {
    if (block.opening) {
      if (block.opening.minor !== value.minor || block.opening.currency !== value.currency) {
        makeWarn(block)(
          'balance-mismatch',
          `Saldo awal pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari yang sudah tercatat (${formatMoney(block.opening)}); nilai pertama dipakai.`,
          pageNumber,
        );
      }
      return;
    }
    block.opening = value;
  };

  const assignClosing = (block: BlockState, value: Money, pageNumber: number): void => {
    if (block.closing) {
      if (block.closing.minor !== value.minor || block.closing.currency !== value.currency) {
        makeWarn(block)(
          'balance-mismatch',
          `Saldo akhir pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari yang sudah tercatat (${formatMoney(block.closing)}); nilai pertama dipakai.`,
          pageNumber,
        );
      }
      return;
    }
    block.closing = value;
  };

  const assignTotal = (
    block: BlockState,
    field: 'credit' | 'debit',
    value: Money,
    pageNumber: number,
  ): void => {
    const existing = block[field];
    if (existing) {
      if (existing.minor !== value.minor || existing.currency !== value.currency) {
        const name = field === 'credit' ? 'masuk' : 'keluar';
        makeWarn(block)(
          'total-mismatch',
          `Total ${name} pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari ringkasan sebelumnya (${formatMoney(existing)}); nilai pertama dipakai.`,
          pageNumber,
        );
      }
      return;
    }
    block[field] = value;
  };

  const assignCount = (block: BlockState, value: number, pageNumber: number): void => {
    if (block.transactionCount !== undefined) {
      if (block.transactionCount !== value) {
        makeWarn(block)(
          'count-mismatch',
          `Jumlah transaksi pada halaman ${pageNumber} (${value}) berbeda dari ringkasan sebelumnya (${block.transactionCount}); nilai pertama dipakai.`,
          pageNumber,
        );
      }
      return;
    }
    block.transactionCount = value;
  };

  const applySummary = (
    block: BlockState,
    labelRaw: string,
    rawValue: string,
    pageNumber: number,
  ): void => {
    const label = labelRaw.replace(/\s+/g, ' ').trim().toLowerCase();
    if (label === 'jumlah transaksi') {
      const token = /-?\d[\d.,]*/.exec(rawValue)?.[0];
      if (!token) {
        makeWarn(block)(
          'missing-amount',
          `Jumlah transaksi pada halaman ${pageNumber} tidak ditemukan pada ringkasan.`,
          pageNumber,
        );
        return;
      }
      const digits = token.replace(/[.,]/g, '');
      const count = Number(digits);
      if (!/^\d+$/.test(digits) || !Number.isSafeInteger(count)) {
        makeWarn(block)(
          'invalid-amount',
          `Jumlah transaksi pada halaman ${pageNumber} tidak dapat dibaca: "${token}".`,
          pageNumber,
        );
        return;
      }
      assignCount(block, count, pageNumber);
      return;
    }

    const token = /[-+]?\(?\d[\d.,]*\)?-?/.exec(rawValue)?.[0];
    if (!token) {
      makeWarn(block)(
        'missing-amount',
        `Nilai ringkasan "${labelRaw}" pada halaman ${pageNumber} tidak ditemukan.`,
        pageNumber,
      );
      return;
    }
    const parsed = parseMoney(token, currency);
    if (!parsed) {
      makeWarn(block)(
        'invalid-amount',
        `Nilai ringkasan "${labelRaw}" pada halaman ${pageNumber} tidak dapat dibaca: "${token}".`,
        pageNumber,
      );
      return;
    }
    const magnitude = money(Math.abs(parsed.minor), currency);
    if (label === 'saldo awal') assignOpening(block, magnitude, pageNumber);
    else if (label === 'saldo akhir') assignClosing(block, magnitude, pageNumber);
    else if (label === 'total masuk') assignTotal(block, 'credit', magnitude, pageNumber);
    else assignTotal(block, 'debit', magnitude, pageNumber);
  };

  for (const page of pages) {
    for (const line of page.lines) {
      const trimmed = line.text.replace(/\s+/g, ' ').trim();
      if (!trimmed) continue;

      const blockMatch = BLOCK_HEADING.exec(trimmed);
      if (blockMatch) {
        switchBlock((blockMatch[1] ?? '').trim());
        continue;
      }

      if (isGoPayColumnHeader(line)) {
        updateAnchors(line, anchors);
        inSummary = false;
        continue;
      }

      const summaryMatch = SUMMARY_LINE.exec(trimmed);
      if (summaryMatch) {
        finalize();
        inSummary = true;
        if (!currentBlock) {
          makeWarn(null)(
            'unparsed-line',
            `Baris ringkasan pada halaman ${page.number} berada di luar blok dompet dan diabaikan.`,
            page.number,
          );
          continue;
        }
        applySummary(currentBlock, summaryMatch[1] ?? '', summaryMatch[2] ?? '', page.number);
        continue;
      }
      if (inSummary) continue;

      if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) continue;

      const idMatch = ID_LINE.exec(trimmed);
      if (idMatch) {
        if (!currentDraft) {
          makeWarn(currentBlock)(
            'unparsed-line',
            `Baris ID transaksi pada halaman ${page.number} tidak terkait transaksi dan diabaikan.`,
            page.number,
          );
          continue;
        }
        currentDraft.externalId = `${currentDraft.externalId ?? ''}${(idMatch[1] ?? '').replace(/\s+/g, '')}`;
        expectingIdContinuation = true;
        continue;
      }

      const content = readGoPayLineContent(
        line,
        anchors,
        currency,
        page.number,
        makeWarn(currentBlock),
      );

      if (content.dateText !== undefined) {
        finalize();
        if (!currentBlock) switchBlock(undefined);
        const rowBlock = currentBlock;
        if (!rowBlock) continue;
        const parsedDate = parseDateToken(content.dateText);
        if (!parsedDate) {
          makeWarn(rowBlock)(
            'invalid-date',
            `Tanggal "${content.dateText}" pada halaman ${page.number} bukan tanggal kalender yang valid; baris dilewati.`,
            page.number,
          );
          continue;
        }
        let time: string | undefined;
        if (content.timeText !== undefined) {
          if (isValidTime(content.timeText)) time = content.timeText;
          else {
            makeWarn(rowBlock)(
              'unparsed-line',
              `Jam "${content.timeText}" pada halaman ${page.number} tidak dikenali dan diabaikan.`,
              page.number,
            );
          }
        }
        currentDraft = {
          block: rowBlock,
          date: parsedDate,
          ...(time ? { time } : {}),
          descriptionParts: [...content.texts],
          ...(content.methodText ? { paymentMethod: content.methodText } : {}),
          ...(content.amount ? { nominal: content.amount } : {}),
          pages: [page.number],
          invalid: content.fatal,
          page: page.number,
        };
        continue;
      }

      if (expectingIdContinuation && currentDraft) {
        if (isIdContinuationFragment(trimmed)) {
          const fragment = trimmed.replace(/\s+/g, '');
          currentDraft.externalId = `${currentDraft.externalId ?? ''}${fragment}`;
          if (!currentDraft.pages.includes(page.number)) currentDraft.pages.push(page.number);
        } else {
          // Bukan fragmen ID (prosa/deskripsi/footer): hentikan mode lanjutan dan abaikan
          // baris ini agar tidak mencemari ID maupun keterangan transaksi.
          expectingIdContinuation = false;
        }
        continue;
      }

      if (!currentDraft) {
        if (content.amount || content.fatal) {
          makeWarn(currentBlock)(
            'unparsed-line',
            `Baris pada halaman ${page.number} memuat nominal di luar transaksi dan diabaikan.`,
            page.number,
          );
        }
        continue;
      }

      const draft = currentDraft;
      const contributed =
        content.texts.length > 0 ||
        content.timeText !== undefined ||
        content.methodText !== undefined ||
        content.amount !== undefined ||
        content.fatal;
      if (!contributed) continue;
      if (!draft.pages.includes(page.number)) draft.pages.push(page.number);
      draft.descriptionParts.push(...content.texts);
      draft.invalid = draft.invalid || content.fatal;
      if (content.timeText !== undefined && !draft.time) {
        if (isValidTime(content.timeText)) draft.time = content.timeText;
        else {
          makeWarn(draft.block)(
            'unparsed-line',
            `Jam "${content.timeText}" pada halaman ${page.number} tidak dikenali dan diabaikan.`,
            page.number,
          );
        }
      }
      if (content.methodText && !draft.paymentMethod) draft.paymentMethod = content.methodText;
      if (content.amount) {
        if (draft.nominal) {
          draft.invalid = true;
          makeWarn(draft.block)(
            'unparsed-line',
            `Baris lanjutan halaman ${page.number} memuat nominal tambahan untuk transaksi yang sama.`,
            page.number,
          );
        } else {
          draft.nominal = content.amount;
        }
      }
    }
  }
  finalize();

  const statements: Statement[] = order.map((block) => {
    const totals: StatementTotals = {};
    if (block.credit) totals.credit = block.credit;
    if (block.debit) totals.debit = block.debit;
    if (block.transactionCount !== undefined) totals.transactionCount = block.transactionCount;
    const hasTotals =
      totals.credit !== undefined ||
      totals.debit !== undefined ||
      totals.transactionCount !== undefined;
    return {
      provider: 'GoPay',
      variant: 'dompet-digital',
      currency,
      ...(block.account ? { account: block.account } : {}),
      ...(periodInfo ? { period: periodInfo } : {}),
      ...(block.opening ? { openingBalance: block.opening } : {}),
      ...(block.closing ? { closingBalance: block.closing } : {}),
      ...(hasTotals ? { totals } : {}),
      rows: block.rows,
      warnings: block.warnings,
    };
  });

  if (statements.length === 0) {
    return [
      {
        provider: 'GoPay',
        variant: 'dompet-digital',
        currency,
        ...(periodInfo ? { period: periodInfo } : {}),
        rows: [],
        warnings: looseWarnings,
      },
    ];
  }
  if (looseWarnings.length > 0) statements[0]?.warnings.unshift(...looseWarnings);
  return statements;
}

export const goPayAdapter: StatementAdapter = {
  id: 'gopay-dompet-digital',
  label: 'GoPay',
  matches: isGoPayStatement,
  detectVariant: () => ({ status: 'variant', variant: 'dompet-digital' }),
  parse: parseGoPay,
};
