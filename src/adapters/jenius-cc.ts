import {
  formatMoney,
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
  type StatementPeriod,
  type StatementTotals,
  type TextLine,
  type Warning,
  type WarningCode,
} from '../model';
import type { StatementAdapter } from './registry';

const JENIUS_MARKER = /\bJENIUS\b/i;
const CARD_PRODUCT = /\bKARTU\s+KREDIT\b/i;
const CARD_TITLE = /^[ \t]*LAPORAN\s+TAGIHAN\b/im;
const REQUIRED_HEADER_TOKENS = ['TANGGAL', 'PEMBUKUAN', 'KETERANGAN', 'NOMINAL', 'SALDO'];
const HEADER_TOKENS = new Set([...REQUIRED_HEADER_TOKENS, 'BELANJA']);
const EDGE_TOLERANCE = 4;

const DATE_TOKEN = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/;
const PERIOD_LINE = /^[ \t]*PERIODE\s+TAGIHAN\b\s*[:=]?\s*([^\n]+)/im;
const PERIOD_RANGE =
  /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\s*(?:-|–|s\.?d\.?|sampai|hingga)\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i;
const SUMMARY_HEADING = /^Ringkasan\s+Tagihan\b/i;
const SUMMARY_LINE =
  /^(Tagihan\s+Sebelumnya|Tagihan\s+Baru|Total\s+Pembelian|Total\s+Pembayaran|Total\s+Bunga|Total\s+Biaya)\s*[:=]?\s*(.+)$/i;
const STATEMENT_DATE_LINE = /^Tanggal\s+Cetak\s*[:=]\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i;
const DUE_DATE_LINE = /^Jatuh\s+Tempo\s*[:=]\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i;
const CARD_NUMBER_LINE = /^(?:Nomor\s+Kartu|Kartu)\s*[:=]\s*(.+)$/i;
const PERIOD_HEADER_LINE = /^Periode\s+Tagihan\b/i;
const POSTED_SUBLINE = /^Pembukuan\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/i;
const ORIGIN_LINE = /^Asal\s+([A-Z]{3})\s+([\d.,]+)(?:\s*·\s*kurs\s+(.+))?$/i;

const IGNORED_LINE_PATTERNS: RegExp[] = [
  /^JENIUS\b/i,
  /^KARTU\s+KREDIT\b/i,
  /^LAPORAN\s+TAGIHAN\b/i,
  /^Nama\b/i,
  /^Mata\s+Uang\b/i,
  /^Halaman\s+\d+\b/i,
  /^Dicetak\b/i,
  /^[-=_*\s]+$/,
  /\bHalaman\s+\d+\s*(?:dari|\/)\s*\d+\b/i,
];

const REPAYMENT_WITHOUT_PURCHASES_MESSAGE =
  'Pelunasan tercatat tanpa rincian pembelian di berkas ini. Rincian pembelian tidak bisa ditampilkan.';

type Warn = (code: WarningCode, message: string, page?: number) => void;

interface CardAnchors {
  purchaseDateX?: number;
  postedDateX?: number;
  nominalX?: number;
  saldoX?: number;
}

type CardBand = 'description' | 'nominal' | 'saldo' | 'unknown';

interface CardLineContent {
  texts: string[];
  purchaseDateText?: string;
  postedDateText?: string;
  nominal?: Money;
  balance?: Money;
  fatal: boolean;
}

interface DateParts {
  year: number;
  month: number;
  day: number;
  iso: string;
}

interface BillingRange {
  start: DateParts;
  end: DateParts;
}

interface CardDraft {
  date: string;
  postedDate?: string;
  descriptionParts: string[];
  nominal: Money;
  originalAmount?: Money;
  exchangeRate?: Money;
  balance?: Money;
  pages: number[];
  invalid: boolean;
  page: number;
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

function isCardColumnHeader(line: TextLine): boolean {
  const tokens = lineTokens(line);
  if (tokens.length < REQUIRED_HEADER_TOKENS.length) return false;
  if (!tokens.every((token) => HEADER_TOKENS.has(token))) return false;
  return REQUIRED_HEADER_TOKENS.every((token) => tokens.includes(token));
}

/**
 * Penanda laporan tagihan kartu kredit Jenius: penyedia JENIUS, produk KARTU KREDIT,
 * judul LAPORAN TAGIHAN, dan tabel berkolom Tanggal Belanja/Pembukuan/Nominal.
 * Tidak bentrok dengan laporan rekening Jenius yang berjudul LAPORAN REKENING.
 */
export function isJeniusCardStatement(pages: Page[]): boolean {
  const text = allText(pages);
  if (!JENIUS_MARKER.test(text)) return false;
  if (!CARD_PRODUCT.test(text)) return false;
  if (!CARD_TITLE.test(text)) return false;
  return pages.some((page) => page.lines.some((line) => isCardColumnHeader(line)));
}

function updateAnchors(line: TextLine, anchors: CardAnchors): void {
  for (const run of line.runs) {
    const label = run.text
      .trim()
      .toUpperCase()
      .replace(/[:.=]+$/g, '')
      .replace(/\s+/g, ' ');
    if (label === 'TANGGAL BELANJA' || label === 'TANGGAL') anchors.purchaseDateX = run.x;
    else if (label === 'PEMBUKUAN') anchors.postedDateX = run.x;
    else if (label === 'NOMINAL') anchors.nominalX = run.x;
    else if (label === 'SALDO') anchors.saldoX = run.x;
  }
}

/**
 * Kolom angka dicetak rata kanan. Batas antarkolom ditentukan dari tepi kanan
 * angka terhadap awal kolom berikutnya agar angka panjang tetap di kolomnya.
 */
function bandFor(rightEdge: number, anchors: CardAnchors): CardBand {
  if (anchors.nominalX === undefined || anchors.saldoX === undefined) return 'unknown';
  const entries: { x: number; band: 'nominal' | 'saldo' }[] = [
    { x: anchors.nominalX, band: 'nominal' },
    { x: anchors.saldoX, band: 'saldo' },
  ];
  entries.sort((a, b) => a.x - b.x);
  const first = entries[0];
  if (!first) return 'unknown';
  if (rightEdge < first.x - EDGE_TOLERANCE) return 'description';
  let chosen: CardBand = first.band;
  for (const entry of entries) {
    if (rightEdge >= entry.x - EDGE_TOLERANCE) chosen = entry.band;
  }
  return chosen;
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

function buildDate(year: number, month: number, day: number): DateParts | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (monthDays === undefined || day > monthDays) return null;
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, iso };
}

function parseFullDate(dayText: string, monthText: string, yearText: string): string | null {
  const year = parseYearToken(yearText);
  if (year === null) return null;
  return buildDate(year, Number(monthText), Number(dayText))?.iso ?? null;
}

function formatIdDate(parts: DateParts): string {
  return `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}/${parts.year}`;
}

function parseBillingPeriod(
  text: string,
): { period: StatementPeriod; range: BillingRange } | undefined {
  const line = PERIOD_LINE.exec(text);
  const raw = line?.[1]?.trim();
  if (!raw) return undefined;
  const match = PERIOD_RANGE.exec(raw);
  if (!match) return undefined;
  const startYear = parseYearToken(match[3] ?? '');
  const endYear = parseYearToken(match[6] ?? '');
  if (startYear === null || endYear === null) return undefined;
  const start = buildDate(startYear, Number(match[2]), Number(match[1]));
  const end = buildDate(endYear, Number(match[5]), Number(match[4]));
  if (!start || !end || end.iso < start.iso) return undefined;

  const months: string[] = [];
  let year = start.year;
  let month = start.month;
  for (let guard = 0; guard < 24; guard += 1) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    if (year === end.year && month === end.month) break;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return {
    period: { months, raw, startDate: start.iso, endDate: end.iso },
    range: { start, end },
  };
}

function resolveDateToken(
  token: string,
  range: BillingRange | undefined,
  pageNumber: number,
  label: string,
  warn: Warn,
): string | null {
  const match = DATE_TOKEN.exec(token);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const yearText = match[3];

  if (yearText !== undefined) {
    const year = parseYearToken(yearText);
    const date = year === null ? null : buildDate(year, month, day);
    if (!date) {
      warn(
        'invalid-date',
        `Tanggal ${label} "${token}" pada halaman ${pageNumber} bukan tanggal kalender yang valid; baris dilewati.`,
        pageNumber,
      );
      return null;
    }
    if (range && (date.iso < range.start.iso || date.iso > range.end.iso)) {
      warn(
        'period-mismatch',
        `Tanggal ${label} "${token}" pada halaman ${pageNumber} berada di luar periode tagihan (${formatIdDate(range.start)} - ${formatIdDate(range.end)}); baris dilewati.`,
        pageNumber,
      );
      return null;
    }
    return date.iso;
  }

  if (!buildDate(2000, month, day)) {
    warn(
      'invalid-date',
      `Tanggal ${label} "${token}" pada halaman ${pageNumber} bukan tanggal kalender yang valid; baris dilewati.`,
      pageNumber,
    );
    return null;
  }
  if (!range) {
    warn(
      'period-missing',
      `Tahun untuk tanggal ${label} "${token}" pada halaman ${pageNumber} tidak dapat ditentukan (periode tagihan tidak ditemukan); baris dilewati tanpa menebak.`,
      pageNumber,
    );
    return null;
  }
  for (let year = range.start.year - 1; year <= range.end.year + 1; year += 1) {
    const date = buildDate(year, month, day);
    if (date && date.iso >= range.start.iso && date.iso <= range.end.iso) return date.iso;
  }
  warn(
    'period-mismatch',
    `Tanggal ${label} "${token}" pada halaman ${pageNumber} berada di luar periode tagihan (${formatIdDate(range.start)} - ${formatIdDate(range.end)}); baris dilewati tanpa menebak tahun.`,
    pageNumber,
  );
  return null;
}

function readCardLineContent(
  line: TextLine,
  anchors: CardAnchors,
  currency: CurrencyCode,
  pageNumber: number,
  warn: Warn,
): CardLineContent {
  const texts: string[] = [];
  let purchaseDateText: string | undefined;
  let postedDateText: string | undefined;
  let nominal: Money | undefined;
  let balance: Money | undefined;
  let fatal = false;

  const fail = (code: WarningCode, message: string): void => {
    fatal = true;
    warn(code, message, pageNumber);
  };

  for (const run of line.runs) {
    const text = run.text.trim();
    if (!text) continue;

    if (DATE_TOKEN.test(text)) {
      const nearPurchase =
        anchors.purchaseDateX !== undefined && Math.abs(run.x - anchors.purchaseDateX) <= 14;
      const nearPosted =
        anchors.postedDateX !== undefined && Math.abs(run.x - anchors.postedDateX) <= 14;
      if (nearPosted) {
        if (postedDateText) {
          warn(
            'unparsed-line',
            `Tanggal pembukuan ganda pada halaman ${pageNumber} diabaikan.`,
            pageNumber,
          );
        } else {
          postedDateText = text;
        }
        continue;
      }
      if (nearPurchase) {
        if (purchaseDateText) {
          warn(
            'unparsed-line',
            `Tanggal belanja ganda pada halaman ${pageNumber} diabaikan.`,
            pageNumber,
          );
        } else {
          purchaseDateText = text;
        }
        continue;
      }
      if (!purchaseDateText) purchaseDateText = text;
      else if (!postedDateText) postedDateText = text;
      else {
        warn('unparsed-line', `Tanggal tambahan pada halaman ${pageNumber} diabaikan.`, pageNumber);
      }
      continue;
    }

    const band = bandFor(run.x + run.width, anchors);
    if (band === 'description') {
      texts.push(text);
      continue;
    }
    if (band === 'unknown') {
      if (looksLikeAmount(text)) {
        fail(
          'unparsed-line',
          `Nominal pada halaman ${pageNumber} berada di luar kolom mutasi yang dikenali.`,
        );
      } else {
        texts.push(text);
      }
      continue;
    }
    if (!looksLikeAmount(text)) {
      texts.push(text);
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
        fail('invalid-amount', `Nominal "${text}" pada halaman ${pageNumber} tidak dapat dibaca.`);
      }
      continue;
    }

    if (band === 'saldo') {
      if (balance) {
        warn('unparsed-line', `Saldo ganda pada halaman ${pageNumber} diabaikan.`, pageNumber);
      } else {
        // Saldo dipertahankan bertanda agar saldo lebih bayar (negatif) tetap akurat.
        balance = value;
      }
    } else if (nominal) {
      fail('unparsed-line', `Satu baris halaman ${pageNumber} memuat lebih dari satu nominal.`);
    } else {
      // Bertanda seperti tercantum: negatif = pembelian/bunga/biaya, positif = pelunasan.
      nominal = value;
    }
  }

  return {
    texts,
    ...(purchaseDateText ? { purchaseDateText } : {}),
    ...(postedDateText ? { postedDateText } : {}),
    ...(nominal ? { nominal } : {}),
    ...(balance ? { balance } : {}),
    fatal,
  };
}

function parseOriginText(
  text: string,
  statementCurrency: CurrencyCode,
): { originalAmount: Money; exchangeRate?: Money } | null {
  const match = ORIGIN_LINE.exec(text.trim());
  if (!match) return null;
  const originalCurrency = (match[1] ?? '').toUpperCase();
  const original = parseMoney(match[2] ?? '', originalCurrency);
  if (!original) return null;
  const rateRaw = (match[3] ?? '').trim();
  let exchangeRate: Money | undefined;
  if (rateRaw && !/^tidak\s+tersedia$/i.test(rateRaw)) {
    const rateToken = /([\d.,]+)/.exec(rateRaw.replace(/^Rp\s*/i, ''))?.[1];
    if (rateToken) {
      const parsed = parseMoney(rateToken, statementCurrency);
      if (parsed) exchangeRate = money(Math.abs(parsed.minor), statementCurrency);
    }
  }
  return { originalAmount: original, ...(exchangeRate ? { exchangeRate } : {}) };
}

function classifyCardEntry(description: string, kind: MutationKind): MutationEntryType {
  if (kind === 'credit') return 'repayment';
  if (/\b(BUNGA|INTEREST)\b/i.test(description)) return 'interest';
  if (/\b(BIAYA|DENDA|ADMINISTRASI|ADMIN|FEE|PAJAK|TAX|MATERAI)\b/i.test(description)) return 'fee';
  return 'purchase';
}

/**
 * Membaca laporan tagihan kartu kredit Jenius berformat teks. Tanggal transaksi
 * (belanja) dan tanggal pembukuan dipisah; tanggal DD/MM tanpa tahun diselesaikan
 * dari periode tagihan sehingga pembelian Desember pada tagihan Januari tetap
 * jatuh di tahun sebelumnya. Ringkasan tagihan hanya dipakai untuk saldo awal/akhir
 * dan total, bukan sebagai transaksi. Nomor kartu lengkap tidak pernah disimpan.
 */
export function parseCard(pages: Page[]): Statement[] {
  if (!isJeniusCardStatement(pages)) return [];

  const text = allText(pages);
  const currencyMatch = /\bMata\s+Uang\s*[:=]\s*([A-Z]{3})\b/i.exec(text);
  const currency = (currencyMatch?.[1] ?? 'IDR').toUpperCase();
  const periodParsed = parseBillingPeriod(text);
  const range = periodParsed?.range;

  let statementDate: string | undefined;
  let dueDate: string | undefined;
  let cardLast4: string | undefined;
  for (const page of pages) {
    for (const line of page.lines) {
      const trimmed = line.text.replace(/\s+/g, ' ').trim();
      if (!statementDate) {
        const match = STATEMENT_DATE_LINE.exec(trimmed);
        if (match)
          statementDate =
            parseFullDate(match[1] ?? '', match[2] ?? '', match[3] ?? '') ?? undefined;
      }
      if (!dueDate) {
        const match = DUE_DATE_LINE.exec(trimmed);
        if (match)
          dueDate = parseFullDate(match[1] ?? '', match[2] ?? '', match[3] ?? '') ?? undefined;
      }
      if (!cardLast4) {
        const match = CARD_NUMBER_LINE.exec(trimmed);
        if (match) {
          const digits = (match[1] ?? '').replace(/\D/g, '');
          if (digits.length >= 4) cardLast4 = digits.slice(-4);
        }
      }
    }
  }

  const cycleSource = periodParsed?.period.startDate ?? statementDate;
  const cycleDay = cycleSource ? Number(cycleSource.slice(8, 10)) : NaN;
  const billing: BillingInfo = {
    ...(statementDate ? { statementDate } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(Number.isInteger(cycleDay) && cycleDay >= 1 && cycleDay <= 31
      ? { billingCycleDay: cycleDay }
      : {}),
  };

  const warnings: Warning[] = [];
  const rows: Row[] = [];
  const anchors: CardAnchors = {};
  let currentDraft: CardDraft | null = null;
  let opening: Money | undefined;
  let closing: Money | undefined;
  let declaredCredit: Money | undefined;
  // Ringkasan bisa berulang di beberapa halaman: simpan total debit per label agar
  // Total Pembelian/Bunga/Biaya tidak dijumlahkan dua kali.
  const declaredDebits = new Map<string, Money>();

  const warn: Warn = (code, message, page) => {
    warnings.push(
      page === undefined
        ? { code, message, severity: 'warning' }
        : { code, message, severity: 'warning', page },
    );
  };

  const finalize = (): void => {
    const draft = currentDraft;
    if (!draft) return;
    currentDraft = null;
    if (draft.invalid) return;
    const description = describe(draft.descriptionParts);
    const kind: MutationKind = draft.nominal.minor < 0 ? 'debit' : 'credit';
    rows.push({
      date: draft.date,
      description,
      kind,
      entryType: classifyCardEntry(description, kind),
      amount: draft.nominal,
      ...(draft.balance ? { balance: draft.balance } : {}),
      ...(draft.postedDate ? { postedDate: draft.postedDate } : {}),
      ...(draft.originalAmount ? { originalAmount: draft.originalAmount } : {}),
      ...(draft.exchangeRate ? { exchangeRate: draft.exchangeRate } : {}),
      pages: [...draft.pages].sort((a, b) => a - b),
    });
  };

  const assignOpening = (value: Money, pageNumber: number): void => {
    if (opening) {
      if (opening.minor !== value.minor || opening.currency !== value.currency) {
        warn(
          'balance-mismatch',
          `Tagihan sebelumnya pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari yang sudah tercatat (${formatMoney(opening)}); nilai pertama dipakai.`,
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
          `Tagihan baru pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari yang sudah tercatat (${formatMoney(closing)}); nilai pertama dipakai.`,
          pageNumber,
        );
      }
      return;
    }
    closing = value;
  };

  const parseSummaryAmount = (raw: string): Money | null => {
    const token = /[-+]?\(?\d[\d.,]*\)?-?/.exec(raw)?.[0];
    if (!token) return null;
    const parsed = parseMoney(token, currency);
    return parsed ?? null;
  };

  const handleSummary = (labelText: string, rawValue: string, pageNumber: number): void => {
    const label = labelText.replace(/\s+/g, ' ').trim().toLowerCase();
    const parsed = parseSummaryAmount(rawValue);
    if (!parsed) {
      warn(
        'invalid-amount',
        `Nilai ringkasan "${labelText}" pada halaman ${pageNumber} tidak dapat dibaca: "${rawValue}".`,
        pageNumber,
      );
      return;
    }
    // Tagihan sebelumnya/baru dipertahankan bertanda (bisa negatif saat lebih bayar).
    if (label === 'tagihan sebelumnya') assignOpening(parsed, pageNumber);
    else if (label === 'tagihan baru') assignClosing(parsed, pageNumber);
    else if (label === 'total pembayaran') {
      const amount = money(Math.abs(parsed.minor), currency);
      if (
        declaredCredit &&
        (declaredCredit.minor !== amount.minor || declaredCredit.currency !== amount.currency)
      ) {
        warn(
          'total-mismatch',
          `Total pembayaran pada halaman ${pageNumber} berbeda dari ringkasan sebelumnya; nilai pertama dipakai.`,
          pageNumber,
        );
      } else if (!declaredCredit) {
        declaredCredit = amount;
      }
    } else {
      const amount = money(Math.abs(parsed.minor), currency);
      const existing = declaredDebits.get(label);
      if (existing) {
        if (existing.minor !== amount.minor || existing.currency !== amount.currency) {
          warn(
            'total-mismatch',
            `Nilai "${labelText}" pada halaman ${pageNumber} berbeda dari ringkasan sebelumnya; nilai pertama dipakai.`,
            pageNumber,
          );
        }
      } else {
        declaredDebits.set(label, amount);
      }
    }
  };

  let inSummary = false;
  for (const page of pages) {
    for (const line of page.lines) {
      const trimmed = line.text.replace(/\s+/g, ' ').trim();
      if (!trimmed) continue;

      if (SUMMARY_HEADING.test(trimmed)) {
        finalize();
        inSummary = true;
        continue;
      }
      const summaryMatch = SUMMARY_LINE.exec(trimmed);
      if (summaryMatch) {
        finalize();
        inSummary = true;
        handleSummary(summaryMatch[1] ?? '', summaryMatch[2] ?? '', page.number);
        continue;
      }

      if (isCardColumnHeader(line)) {
        updateAnchors(line, anchors);
        inSummary = false;
        continue;
      }
      if (inSummary) continue;

      if (
        CARD_NUMBER_LINE.test(trimmed) ||
        STATEMENT_DATE_LINE.test(trimmed) ||
        DUE_DATE_LINE.test(trimmed) ||
        PERIOD_HEADER_LINE.test(trimmed)
      ) {
        continue;
      }
      if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) continue;

      const content = readCardLineContent(line, anchors, currency, page.number, warn);
      const joined = describe(content.texts);
      const hasMoney = content.nominal !== undefined || content.balance !== undefined;
      const isPostedSubline =
        !content.purchaseDateText && !hasMoney && content.postedDateText === undefined
          ? POSTED_SUBLINE.exec(joined)
          : null;
      const isOriginLine =
        !content.purchaseDateText && !hasMoney && content.postedDateText === undefined
          ? ORIGIN_LINE.test(joined)
          : false;

      if (content.purchaseDateText !== undefined) {
        finalize();
        const dateIso = resolveDateToken(
          content.purchaseDateText,
          range,
          page.number,
          'belanja',
          warn,
        );
        if (!dateIso) continue;
        let postedIso: string | undefined;
        if (content.postedDateText !== undefined) {
          postedIso =
            resolveDateToken(content.postedDateText, range, page.number, 'pembukuan', warn) ??
            undefined;
        }
        if (!content.nominal) {
          const label = joined || 'tanpa keterangan';
          warn(
            'missing-amount',
            `Transaksi "${label}" pada halaman ${page.number} tidak memiliki nominal yang dapat dibaca; baris dilewati.`,
            page.number,
          );
          continue;
        }
        currentDraft = {
          date: dateIso,
          ...(postedIso ? { postedDate: postedIso } : {}),
          descriptionParts: [...content.texts],
          nominal: content.nominal,
          ...(content.balance ? { balance: content.balance } : {}),
          pages: [page.number],
          invalid: content.fatal,
          page: page.number,
        };
        continue;
      }

      if (!currentDraft) {
        if (hasMoney || content.fatal) {
          warn(
            'unparsed-line',
            `Baris pada halaman ${page.number} memuat nominal di luar transaksi dan diabaikan.`,
            page.number,
          );
        }
        continue;
      }

      const draft = currentDraft;
      if (isOriginLine) {
        if (!draft.pages.includes(page.number)) draft.pages.push(page.number);
        const origin = parseOriginText(joined, currency);
        if (!origin) {
          warn(
            'unparsed-line',
            `Baris nominal asal pada halaman ${page.number} tidak dapat dibaca dan diabaikan.`,
            page.number,
          );
        } else if (draft.originalAmount || draft.exchangeRate) {
          warn(
            'unparsed-line',
            `Baris nominal asal ganda pada halaman ${page.number} diabaikan.`,
            page.number,
          );
        } else {
          draft.originalAmount = origin.originalAmount;
          if (origin.exchangeRate) draft.exchangeRate = origin.exchangeRate;
        }
        continue;
      }
      if (isPostedSubline) {
        if (!draft.pages.includes(page.number)) draft.pages.push(page.number);
        const iso = parseFullDate(
          isPostedSubline[1] ?? '',
          isPostedSubline[2] ?? '',
          isPostedSubline[3] ?? '',
        );
        if (!iso) {
          warn(
            'invalid-date',
            `Tanggal pembukuan "${joined}" pada halaman ${page.number} bukan tanggal kalender yang valid; diabaikan.`,
            page.number,
          );
        } else if (draft.postedDate) {
          warn(
            'unparsed-line',
            `Tanggal pembukuan ganda pada halaman ${page.number} diabaikan.`,
            page.number,
          );
        } else {
          draft.postedDate = iso;
        }
        continue;
      }

      const contributed =
        content.texts.length > 0 ||
        hasMoney ||
        content.postedDateText !== undefined ||
        content.fatal;
      if (!contributed) continue;

      if (!draft.pages.includes(page.number)) draft.pages.push(page.number);
      draft.descriptionParts.push(...content.texts);
      draft.invalid = draft.invalid || content.fatal;
      if (content.postedDateText !== undefined && !draft.postedDate) {
        draft.postedDate =
          resolveDateToken(content.postedDateText, range, page.number, 'pembukuan', warn) ??
          undefined;
      }
      if (content.nominal) {
        draft.invalid = true;
        warn(
          'unparsed-line',
          `Baris lanjutan halaman ${page.number} memuat nominal tambahan untuk transaksi yang sama.`,
          page.number,
        );
      }
      if (content.balance) {
        if (draft.balance) {
          draft.invalid = true;
          warn(
            'unparsed-line',
            `Baris lanjutan halaman ${page.number} memuat saldo tambahan untuk transaksi yang sama.`,
            page.number,
          );
        } else {
          draft.balance = content.balance;
        }
      }
    }
  }
  finalize();

  const hasRepayment = rows.some((row) => row.entryType === 'repayment');
  const hasPurchase = rows.some((row) => row.entryType === 'purchase');
  if (hasRepayment && !hasPurchase) {
    warn('repayment-without-purchases', REPAYMENT_WITHOUT_PURCHASES_MESSAGE);
  }

  let totals: StatementTotals | undefined;
  if (declaredCredit || declaredDebits.size > 0) {
    const debitTotalMinor = [...declaredDebits.values()].reduce(
      (sum, item) => sum + BigInt(item.minor),
      0n,
    );
    const canRepresent =
      debitTotalMinor >= 0n && debitTotalMinor <= BigInt(Number.MAX_SAFE_INTEGER);
    totals = {
      ...(declaredCredit ? { credit: declaredCredit } : {}),
      ...(declaredDebits.size > 0 && canRepresent
        ? { debit: money(Number(debitTotalMinor), currency) }
        : {}),
    };
    if (declaredDebits.size > 0 && !canRepresent) {
      warn(
        'amount-overflow',
        'Sebagian perhitungan total pada laporan ini melebihi batas bilangan bulat aman; total tidak ditampilkan agar tidak dibulatkan.',
      );
    }
  }

  return [
    {
      provider: 'Jenius',
      variant: 'format-baru',
      currency,
      account: 'Kartu Kredit',
      ...(cardLast4 ? { cardLast4 } : {}),
      billing,
      ...(periodParsed ? { period: periodParsed.period } : {}),
      ...(opening ? { openingBalance: opening } : {}),
      ...(closing ? { closingBalance: closing } : {}),
      ...(totals ? { totals } : {}),
      rows,
      warnings,
    },
  ];
}

export const jeniusCardAdapter: StatementAdapter = {
  id: 'jenius-kartu-kredit',
  label: 'Jenius',
  matches: isJeniusCardStatement,
  detectVariant: () => ({ status: 'variant', variant: 'format-baru' }),
  parse: parseCard,
};
