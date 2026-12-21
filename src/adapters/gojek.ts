import {
  formatMinor,
  formatMoney,
  money,
  parseMoney,
  type CurrencyCode,
  type Money,
  type Page,
  type Row,
  type Statement,
  type StatementPeriod,
  type Warning,
  type WarningCode,
} from '../model';
import type { StatementAdapter } from './registry';

const GOJEK_MARKER = /\bGOJEK\b/i;
const STATEMENT_TITLE = /^[ \t]*RIWAYAT\s+PESANAN\s+GOJEK\b/im;
const ORDER_SEPARATOR = /^PESANAN\s+\d+\b/i;
const ORDER_NO_LINE = /^(?:No\.?\s+Pesanan|Nomor\s+Pesanan)\s*[:=]\s*(.*)$/i;
const TIME_LINE = /^(?:Waktu|Tanggal)\s*[:=]\s*(.+)$/i;
const SERVICE_LINE = /^(?:Layanan|Jenis\s+Layanan|Service)\s*[:=]\s*(.+)$/i;
const METHOD_LINE = /^(?:Metode(?:\s+Pembayaran)?|Pembayaran)\s*[:=]\s*(.+)$/i;
const DESCRIPTION_LINE = /^(?:Keterangan|Deskripsi|Merchant)\s*[:=]\s*(.+)$/i;
const TOTAL_LINE = /^Total\s*[:=]\s*(.+)$/i;
const SUMMARY_LINE = /^(JUMLAH\s+PESANAN|TOTAL\s+PESANAN)\s*[:=]?\s*(.+)$/i;
const PERIOD_LINE = /^[ \t]*PERIODE\b\s*[:=]?\s*([^\n]+)/im;
const DATE_TIME_VALUE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(.+))?$/;

// Baris alamat jemput/tujuan/pengantaran tidak pernah dibaca sebagai data pesanan.
const ADDRESS_LINE =
  /^(?:Alamat\b|Jemput\b|Tujuan\b|Pengantaran\b|Lokasi\b|Patokan\b|Catatan\b|Penerima\b|Pengirim\b|Rute\b)/i;

const IGNORED_LINE_PATTERNS: RegExp[] = [
  /^GOJEK\b/i,
  /^RIWAYAT\s+PESANAN\s+GOJEK\b/i,
  /^Nama\b/i,
  /^Periode\b/i,
  /^Mata\s+Uang\b/i,
  /^Halaman\s+\d+\b/i,
  /^Dicetak\b/i,
  /^[-=_*\s]+$/,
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

type Warn = (code: WarningCode, message: string, page?: number) => void;

interface OrderDraft {
  date?: string;
  time?: string;
  description?: string;
  service?: string;
  paymentMethod?: string;
  externalId?: string;
  totalMinor?: number;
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

function normalizeLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function isOrderFieldLine(trimmed: string): boolean {
  return (
    ORDER_SEPARATOR.test(trimmed) ||
    ORDER_NO_LINE.test(trimmed) ||
    TIME_LINE.test(trimmed) ||
    SUMMARY_LINE.test(trimmed)
  );
}

/**
 * Penanda riwayat pesanan Gojek: penyedia GOJEK, judul RIWAYAT PESANAN GOJEK,
 * dan minimal satu baris pesanan/ringkasan (PESANAN n, No. Pesanan, Waktu, atau
 * JUMLAH/TOTAL PESANAN). Tidak bentrok dengan GoPay maupun laporan bank.
 */
export function isGojekOrderHistory(pages: Page[]): boolean {
  const text = allText(pages);
  if (!GOJEK_MARKER.test(text)) return false;
  if (!STATEMENT_TITLE.test(text)) return false;
  return pages.some((page) =>
    page.lines.some((line) => isOrderFieldLine(normalizeLine(line.text))),
  );
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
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

function parseYearToken(token: string): number | null {
  let year = Number(token);
  if (token.length === 2) year += 2000;
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  return year;
}

/**
 * Menyeragamkan jam lokal dari berkas menjadi HH:mm 24 jam tanpa konversi zona waktu.
 * Menerima "7:42 AM", "12:15 PM", "00:05", "12:10", "23:59:59". Penanda zona
 * WIB/WITA/WIT yang tercantum di berkas dipertahankan apa adanya di belakang jam.
 */
function normalizeTime(raw: string): string | null {
  const trimmed = raw.trim();
  const zoneMatch = /^(.*?)\s+(WIB|WITA|WIT)$/i.exec(trimmed);
  const cleaned = zoneMatch ? (zoneMatch[1] ?? '').trim() : trimmed;
  const zone = zoneMatch ? ` ${(zoneMatch[2] ?? '').toUpperCase()}` : '';
  const match = /^(\d{1,2})[:.](\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(cleaned);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] === undefined ? 0 : Number(match[3]);
  const meridiem = match[4]?.toUpperCase();
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59)
    return null;
  if (second < 0 || second > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    else if (meridiem === 'PM' && hour !== 12) hour += 12;
  } else if (hour > 23) {
    return null;
  }
  return `${pad2(hour)}:${pad2(minute)}${zone}`;
}

/** Fragmen lanjutan nomor pesanan: satu token mirip ID, bukan prosa atau alamat. */
function isOrderIdFragment(trimmed: string): boolean {
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 24) return false;
  if (!/^[A-Za-z0-9-]+$/.test(trimmed)) return false;
  return /[0-9]/.test(trimmed) || trimmed.endsWith('-');
}

function draftHasContent(draft: OrderDraft): boolean {
  return Boolean(
    draft.date ||
    draft.externalId ||
    draft.service ||
    draft.paymentMethod ||
    draft.description ||
    draft.totalMinor !== undefined,
  );
}

function parsePeriodRaw(raw: string): MonthYear[] {
  const numeric =
    /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\s*(?:-|s\.?d\.?|sampai|hingga)\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i.exec(
      raw,
    );
  if (numeric) {
    const startYear = parseYearToken(numeric[3] ?? '');
    const endYear = parseYearToken(numeric[6] ?? '');
    const startMonth = Number(numeric[2]);
    const endMonth = Number(numeric[5]);
    if (
      startYear !== null &&
      endYear !== null &&
      startMonth >= 1 &&
      startMonth <= 12 &&
      endMonth >= 1 &&
      endMonth <= 12
    ) {
      const from = startYear * 12 + (startMonth - 1);
      const to = endYear * 12 + (endMonth - 1);
      if (to >= from && to - from <= 11) {
        const months: MonthYear[] = [];
        for (let key = from; key <= to; key += 1) {
          months.push({ year: Math.floor(key / 12), month: (key % 12) + 1 });
        }
        return months;
      }
    }
  }
  const single = /([A-Za-z]+)\s+(\d{4})/.exec(raw);
  if (single) {
    const month = MONTH_NUMBERS[(single[1] ?? '').toUpperCase()] ?? null;
    const year = parseYearToken(single[2] ?? '');
    if (month !== null && year !== null) return [{ year, month }];
  }
  return [];
}

function parseGojekPeriod(text: string): StatementPeriod | undefined {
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

/**
 * Membaca riwayat pesanan Gojek menjadi Statement berjenis `estimate`. Setiap blok
 * pesanan menghasilkan satu Row (nomor pesanan, tanggal, jam lokal, layanan, metode,
 * keterangan, total, halaman). Baris alamat apa pun dibuang total sebelum data
 * dibentuk; pesan galat tidak pernah memuat isi baris alamat.
 */
export function parseGojek(pages: Page[]): Statement[] {
  if (!isGojekOrderHistory(pages)) return [];

  const text = allText(pages);
  const currencyMatch = /\bMata\s+Uang\s*[:=]\s*([A-Z]{3})\b/i.exec(text);
  const currency: CurrencyCode = (currencyMatch?.[1] ?? 'IDR').toUpperCase();
  const periodInfo = parseGojekPeriod(text);

  const rows: Row[] = [];
  const warnings: Warning[] = [];
  let currentDraft: OrderDraft | null = null;
  let pendingId = false;
  let inSummary = false;
  let declaredCount: number | undefined;
  let declaredTotal: Money | undefined;

  const warn: Warn = (code, message, page) => {
    warnings.push(
      page === undefined
        ? { code, message, severity: 'warning' }
        : { code, message, severity: 'warning', page },
    );
  };

  const ensureDraft = (pageNumber: number): OrderDraft => {
    if (!currentDraft) {
      currentDraft = { pages: [pageNumber], invalid: false, page: pageNumber };
    } else if (!currentDraft.pages.includes(pageNumber)) {
      currentDraft.pages.push(pageNumber);
    }
    return currentDraft;
  };

  const finalize = (): void => {
    const draft = currentDraft;
    if (!draft) return;
    currentDraft = null;
    pendingId = false;
    if (draft.invalid) return;
    if (!draft.date) {
      warn(
        'unparsed-line',
        `Pesanan pada halaman ${draft.page} tidak memiliki tanggal; dilewati.`,
        draft.page,
      );
      return;
    }
    if (draft.totalMinor === undefined) {
      warn(
        'missing-amount',
        `Pesanan pada halaman ${draft.page} tidak memiliki total yang dapat dibaca; pesanan dilewati.`,
        draft.page,
      );
      return;
    }
    const description = draft.description ?? draft.service ?? 'Pesanan Gojek';
    rows.push({
      date: draft.date,
      ...(draft.time ? { time: draft.time } : {}),
      description,
      kind: 'debit',
      entryType: 'payment',
      ...(draft.service ? { service: draft.service } : {}),
      ...(draft.paymentMethod ? { paymentMethod: draft.paymentMethod } : {}),
      ...(draft.externalId ? { externalId: draft.externalId } : {}),
      amount: money(-Math.abs(draft.totalMinor), currency),
      pages: [...draft.pages].sort((a, b) => a - b),
    });
  };

  const parseAmount = (raw: string): Money | null => {
    const token = /[-+]?\(?\d[\d.,]*\)?-?/.exec(raw)?.[0];
    if (!token) return null;
    const parsed = parseMoney(token, currency);
    return parsed ? money(Math.abs(parsed.minor), currency) : null;
  };

  for (const page of pages) {
    for (const line of page.lines) {
      const trimmed = normalizeLine(line.text);
      if (!trimmed) continue;

      if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) continue;

      const summaryMatch = SUMMARY_LINE.exec(trimmed);
      if (summaryMatch) {
        finalize();
        inSummary = true;
        const label = (summaryMatch[1] ?? '').replace(/\s+/g, ' ').toLowerCase();
        const rawValue = (summaryMatch[2] ?? '').trim();
        if (label === 'jumlah pesanan') {
          const token = /-?\d[\d.,]*/.exec(rawValue)?.[0];
          if (!token) {
            warn(
              'missing-amount',
              `Jumlah pesanan pada halaman ${page.number} tidak ditemukan pada ringkasan.`,
              page.number,
            );
          } else {
            const digits = token.replace(/[.,]/g, '');
            const count = Number(digits);
            if (!/^\d+$/.test(digits) || !Number.isSafeInteger(count)) {
              warn(
                'invalid-amount',
                `Jumlah pesanan pada halaman ${page.number} tidak dapat dibaca: "${token}".`,
                page.number,
              );
            } else if (declaredCount === undefined) {
              declaredCount = count;
            }
          }
        } else {
          const amount = parseAmount(rawValue);
          if (!amount) {
            warn(
              'invalid-amount',
              `Total pesanan pada halaman ${page.number} tidak dapat dibaca: "${rawValue}".`,
              page.number,
            );
          } else if (!declaredTotal) {
            declaredTotal = amount;
          }
        }
        continue;
      }

      if (ADDRESS_LINE.test(trimmed)) {
        // Baris alamat jemput/tujuan/pengantaran dibuang total, tidak pernah dibaca.
        pendingId = false;
        continue;
      }

      if (ORDER_SEPARATOR.test(trimmed)) {
        finalize();
        ensureDraft(page.number);
        inSummary = false;
        continue;
      }

      const orderNoMatch = ORDER_NO_LINE.exec(trimmed);
      if (orderNoMatch) {
        // Tanpa pemisah "PESANAN n", No. Pesanan baru memulai pesanan baru.
        if (currentDraft && draftHasContent(currentDraft)) finalize();
        const draft = ensureDraft(page.number);
        inSummary = false;
        const value = (orderNoMatch[1] ?? '').replace(/\s+/g, '');
        draft.externalId = `${draft.externalId ?? ''}${value}`;
        // Nomor pesanan bisa terpotong ke baris berikutnya meski tanpa tanda '-'.
        pendingId = true;
        continue;
      }

      const timeMatch = TIME_LINE.exec(trimmed);
      if (timeMatch) {
        const draft = ensureDraft(page.number);
        inSummary = false;
        pendingId = false;
        const rawValue = (timeMatch[1] ?? '').trim();
        const parts = DATE_TIME_VALUE.exec(rawValue);
        const iso =
          parts === null
            ? null
            : buildIsoDate(
                parseYearToken(parts[3] ?? '') ?? NaN,
                Number(parts[2]),
                Number(parts[1]),
              );
        if (!iso) {
          draft.invalid = true;
          warn(
            'invalid-date',
            `Waktu "${rawValue}" pada halaman ${page.number} bukan tanggal yang valid; pesanan dilewati.`,
            page.number,
          );
          continue;
        }
        draft.date = iso;
        if (parts?.[4]) {
          const normalized = normalizeTime(parts[4]);
          if (normalized) draft.time = normalized;
          else {
            warn(
              'unparsed-line',
              `Jam "${parts[4]}" pada halaman ${page.number} tidak dikenali dan diabaikan.`,
              page.number,
            );
          }
        }
        continue;
      }

      const serviceMatch = SERVICE_LINE.exec(trimmed);
      if (serviceMatch) {
        const draft = ensureDraft(page.number);
        inSummary = false;
        pendingId = false;
        const value = (serviceMatch[1] ?? '').trim();
        if (value) draft.service = value;
        continue;
      }

      const methodMatch = METHOD_LINE.exec(trimmed);
      if (methodMatch) {
        const draft = ensureDraft(page.number);
        inSummary = false;
        pendingId = false;
        const value = (methodMatch[1] ?? '').trim();
        if (value) draft.paymentMethod = value;
        continue;
      }

      const descriptionMatch = DESCRIPTION_LINE.exec(trimmed);
      if (descriptionMatch) {
        const draft = ensureDraft(page.number);
        inSummary = false;
        pendingId = false;
        const value = (descriptionMatch[1] ?? '').trim();
        if (value) draft.description = value;
        continue;
      }

      const totalMatch = TOTAL_LINE.exec(trimmed);
      if (totalMatch) {
        const draft = ensureDraft(page.number);
        inSummary = false;
        pendingId = false;
        const rawValue = (totalMatch[1] ?? '').trim();
        const amount = parseAmount(rawValue);
        if (!amount) {
          draft.invalid = true;
          warn(
            'invalid-amount',
            `Total "${rawValue}" pada halaman ${page.number} tidak dapat dibaca; pesanan dilewati.`,
            page.number,
          );
        } else {
          draft.totalMinor = amount.minor;
        }
        continue;
      }

      if (pendingId && currentDraft && !inSummary) {
        if (isOrderIdFragment(trimmed)) {
          const fragment = trimmed.replace(/\s+/g, '');
          const draft = ensureDraft(page.number);
          draft.externalId = `${draft.externalId ?? ''}${fragment}`;
        } else {
          pendingId = false;
        }
        continue;
      }

      // Baris lain (termasuk lanjutan alamat) diabaikan dan tidak pernah disimpan.
    }
  }
  finalize();

  if (declaredCount !== undefined && declaredCount !== rows.length) {
    warnings.push({
      code: 'count-mismatch',
      severity: 'warning',
      message: `Jumlah pesanan pada ringkasan ${declaredCount} tidak sama dengan ${rows.length} pesanan yang terbaca.`,
    });
  }
  if (declaredTotal) {
    const sumMinor = rows.reduce((sum, row) => sum + BigInt(Math.abs(row.amount.minor)), 0n);
    if (declaredTotal.currency !== currency || BigInt(declaredTotal.minor) !== sumMinor) {
      const expected =
        sumMinor <= BigInt(Number.MAX_SAFE_INTEGER) ? money(Number(sumMinor), currency) : undefined;
      const diffMinor =
        declaredTotal.currency === currency ? BigInt(declaredTotal.minor) - sumMinor : undefined;
      const difference =
        diffMinor !== undefined &&
        diffMinor >= BigInt(Number.MIN_SAFE_INTEGER) &&
        diffMinor <= BigInt(Number.MAX_SAFE_INTEGER)
          ? money(Number(diffMinor), currency)
          : undefined;
      warnings.push({
        code: 'total-mismatch',
        severity: 'warning',
        message: `Total pesanan pada ringkasan ${formatMoney(declaredTotal)} tidak sama dengan jumlah total pesanan terbaca ${formatMinor(sumMinor, currency)}.`,
        ...(expected ? { expected } : {}),
        actual: declaredTotal,
        ...(difference ? { difference } : {}),
      });
    }
  }

  return [
    {
      provider: 'Gojek',
      variant: 'riwayat-pesanan',
      currency,
      kind: 'estimate',
      ...(periodInfo ? { period: periodInfo } : {}),
      rows,
      warnings,
    },
  ];
}

export const gojekAdapter: StatementAdapter = {
  id: 'gojek-riwayat-pesanan',
  label: 'Gojek',
  matches: isGojekOrderHistory,
  detectVariant: () => ({ status: 'variant', variant: 'riwayat-pesanan' }),
  parse: parseGojek,
};
