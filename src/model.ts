export type CurrencyCode = string;

/** Nilai uang dalam bilangan bulat satuan terkecil (sen untuk IDR/USD) dan kode mata uang. */
export interface Money {
  readonly minor: number;
  readonly currency: CurrencyCode;
}

const CURRENCY_MINOR_DIGITS: Record<string, number> = {
  IDR: 2,
  USD: 2,
  SGD: 2,
  EUR: 2,
  GBP: 2,
  AUD: 2,
  MYR: 2,
  CNY: 2,
  JPY: 0,
  KRW: 0,
};

function minorDigits(currency: string): number {
  return CURRENCY_MINOR_DIGITS[currency] ?? 2;
}

export function money(minor: number, currency: CurrencyCode = 'IDR'): Money {
  const code = currency.trim().toUpperCase();
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError('Nilai uang harus bilangan bulat satuan terkecil yang aman.');
  }
  if (!code) {
    throw new RangeError('Kode mata uang wajib diisi.');
  }
  return { minor, currency: code };
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new TypeError(`Mata uang berbeda: ${a.currency} dan ${b.currency}`);
  }
  return money(a.minor + b.minor, a.currency);
}

/**
 * Membaca angka dari teks laporan tanpa floating point.
 * Menerima format "1,234.50" maupun "1.234,50". Mengembalikan null bila
 * pemisah tidak konsisten atau jumlah digit desimal melebihi presisi mata uang.
 */
export function parseMoney(input: string, currency: CurrencyCode = 'IDR'): Money | null {
  const code = currency.trim().toUpperCase();
  if (!code) return null;
  const digits = minorDigits(code);

  let text = input.trim();
  if (!text) return null;

  let negative = false;
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1).trim();
  } else if (text.startsWith('+')) {
    text = text.slice(1).trim();
  }
  if (text.endsWith('-')) {
    negative = true;
    text = text.slice(0, -1).trim();
  } else if (text.endsWith('+')) {
    text = text.slice(0, -1).trim();
  }

  if (!text || /[-+]/.test(text)) return null;
  text = text.replace(/[\s\u00a0\u202f]/g, '');
  if (!/^[\d.,]+$/.test(text)) return null;

  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  let integerPart: string;
  let fractionPart: string;

  if (lastDot >= 0 && lastComma >= 0) {
    const decimalIsDot = lastDot > lastComma;
    const decimalSep = decimalIsDot ? '.' : ',';
    const groupSep = decimalIsDot ? ',' : '.';
    const decimalPos = text.lastIndexOf(decimalSep);
    integerPart = text.slice(0, decimalPos);
    fractionPart = text.slice(decimalPos + 1);
    const groupPattern = new RegExp(`^\\d{1,3}(\\${groupSep}\\d{3})+$`);
    if (integerPart.includes(decimalSep)) return null;
    if (integerPart.includes(groupSep)) {
      if (!groupPattern.test(integerPart)) return null;
      integerPart = integerPart.replaceAll(groupSep, '');
    }
    if (!/^\d+$/.test(integerPart)) return null;
    if (!/^\d+$/.test(fractionPart)) return null;
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const parts = text.split(sep);
    if (parts.length > 2) {
      const grouped = new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`);
      if (!grouped.test(text)) return null;
      integerPart = parts.join('');
      fractionPart = '';
    } else {
      const before = parts[0] ?? '';
      const after = parts[1] ?? '';
      if (!/^\d+$/.test(before) || !/^\d+$/.test(after)) return null;
      if (after.length === 3 && digits < 3) {
        if (before.length > 3) return null;
        integerPart = before + after;
        fractionPart = '';
      } else if (after.length <= digits) {
        integerPart = before;
        fractionPart = after;
      } else {
        return null;
      }
    }
  } else {
    integerPart = text;
    fractionPart = '';
  }

  if (fractionPart.length > digits) return null;
  fractionPart = fractionPart.padEnd(digits, '0');

  const normalizedInteger = integerPart.replace(/^0+(?=\d)/, '');
  if (normalizedInteger.length > 16) return null;

  const magnitude = BigInt(`${normalizedInteger}${fractionPart}`);
  if (magnitude > BigInt(Number.MAX_SAFE_INTEGER)) return null;

  const minor = Number(magnitude);
  return { minor: negative && minor !== 0 ? -minor : minor, currency: code };
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Memformat satuan terkecil bilangan bulat besar tanpa kehilangan presisi,
 * termasuk total di luar Number.MAX_SAFE_INTEGER.
 */
export function formatMinor(minor: bigint, currency: CurrencyCode): string {
  const code = currency.trim().toUpperCase();
  const digits = minorDigits(code);
  const negative = minor < 0n;
  const raw = (negative ? -minor : minor).toString().padStart(digits + 1, '0');
  const integer = groupThousands(raw.slice(0, raw.length - digits));
  const fraction = digits > 0 ? raw.slice(raw.length - digits) : '';
  const number = fraction ? `${integer},${fraction}` : integer;
  const magnitude = code === 'IDR' ? `Rp${number}` : `${code} ${number}`;
  return negative && minor !== 0n ? `-${magnitude}` : magnitude;
}

export function formatMoney(value: Money): string {
  return formatMinor(BigInt(value.minor), value.currency);
}

export function formatUnsignedMoney(value: Money): string {
  return formatMinor(BigInt(Math.abs(value.minor)), value.currency);
}

export function formatSignedMoney(value: Money): string {
  if (value.minor > 0) return `+${formatMinor(BigInt(value.minor), value.currency)}`;
  return formatMoney(value);
}

export type WarningCode =
  | 'invalid-pdf'
  | 'encrypted-pdf'
  | 'scanned-pdf'
  | 'unknown-format'
  | 'ambiguous-variant'
  | 'amount-overflow'
  | 'no-transactions'
  | 'unparsed-line'
  | 'invalid-date'
  | 'invalid-amount'
  | 'missing-amount'
  | 'period-missing'
  | 'period-mismatch'
  | 'balance-mismatch'
  | 'balance-unverified'
  | 'total-mismatch'
  | 'count-mismatch'
  | 'repayment-without-purchases';

export interface Warning {
  code: WarningCode;
  message: string;
  severity: 'warning' | 'error';
  page?: number;
  /** Nilai yang diharapkan menurut perhitungan, bila peringatan berupa selisih. */
  expected?: Money;
  /** Nilai yang tercatat di laporan, bila peringatan berupa selisih. */
  actual?: Money;
  /** actual dikurangi expected dalam mata uang yang sama, bila dapat dihitung. */
  difference?: Money;
}

export type MutationKind = 'debit' | 'credit';

/** Jenis semantik mutasi dari keterangan laporan, terpisah dari arah `kind`. */
export type MutationEntryType =
  | 'transfer'
  | 'payment'
  | 'interest'
  | 'tax'
  | 'purchase'
  | 'repayment'
  | 'fee'
  | 'topup'
  | 'other';

/** Metadata tujuan transfer/virtual account yang dinormalisasi oleh adapter laporan. */
export interface RowTransferDestination {
  kind: 'account' | 'virtual-account';
  /** Label tujuan yang dirapikan untuk tampilan tanpa kode teknis penyedia. */
  label: string;
  /** Identitas stabil lintas transaksi untuk fitur ingat rekening, bila tersedia. */
  externalId?: string;
}

export interface Row {
  /** Tanggal kalender sumber dalam format YYYY-MM-DD, tanpa konversi zona waktu. */
  date: string;
  /** Jam transaksi lokal dari dokumen (mis. "HH:mm" / "HH:mm:ss"), tanpa konversi zona waktu. */
  time?: string;
  description: string;
  kind: MutationKind;
  /** Jenis mutasi yang dikenali adapter dari keterangan laporan, bila tersedia. */
  entryType?: MutationEntryType;
  /** Metadata tujuan transfer/virtual account yang dikenali adapter, bila tersedia. */
  transferDestination?: RowTransferDestination;
  /** Jenis layanan untuk riwayat pesanan (mis. "GoRide", "GoFood", "GoSend"). */
  service?: string;
  /** Metode pembayaran seperti tertulis di berkas (mis. "GoPay Saldo", "QRIS"). */
  paymentMethod?: string;
  /** ID transaksi utuh dari dokumen, termasuk hasil pemulihan potongan lintas baris/halaman. */
  externalId?: string;
  /** Bertanda: debit negatif, kredit positif. */
  amount: Money;
  balance?: Money;
  /** Tanggal pembukuan bank (YYYY-MM-DD), bila tercantum dan berbeda dari tanggal transaksi. */
  postedDate?: string;
  /** Nominal asal sebelum dikonversi ke mata uang yang dibukukan (mis. USD 12.50). */
  originalAmount?: Money;
  /** Kurs yang tercantum di berkas untuk nominal asal, dalam mata uang yang dibukukan. */
  exchangeRate?: Money;
  /** Nomor halaman sumber (1-based), bisa lebih dari satu untuk baris lintas halaman. */
  pages: number[];
}

export interface BillingInfo {
  /** Tanggal cetak tagihan kartu kredit (YYYY-MM-DD). */
  statementDate?: string;
  /** Tanggal jatuh tempo tagihan (YYYY-MM-DD). */
  dueDate?: string;
  /** Hari batas siklus tagihan (mis. 26), bila diketahui dari periode tagihan. */
  billingCycleDay?: number;
}

export interface StatementPeriod {
  /** Bulan yang dicakup periode, urut, dalam format YYYY-MM. */
  months: string[];
  /** Teks PERIODE seperti tercantum di laporan. */
  raw?: string;
  /** Tanggal awal periode tagihan (YYYY-MM-DD), bila tercantum. */
  startDate?: string;
  /** Tanggal akhir periode tagihan (YYYY-MM-DD), bila tercantum. */
  endDate?: string;
}

/** Ringkasan total yang dicantumkan footer laporan, bila ada. */
export interface StatementTotals {
  /** Total mutasi kredit menurut laporan (nilai positif). */
  credit?: Money;
  /** Total mutasi debit menurut laporan (nilai positif). */
  debit?: Money;
  transactionCount?: number;
  /** Jumlah transaksi kredit yang dicantumkan di samping total mutasi kredit. */
  creditCount?: number;
  /** Jumlah transaksi debit yang dicantumkan di samping total mutasi debit. */
  debitCount?: number;
}

type StatementKind = 'ledger' | 'estimate';

export interface Statement {
  provider: string;
  variant: string;
  currency: CurrencyCode;
  /** 'estimate' menandai riwayat pesanan tanpa bukti pembayaran; tidak dihitung ke total terverifikasi. */
  kind?: StatementKind;
  /**
   * Nama subrekening/blok seperti tertulis di berkas (mis. "Rekening Utama", "Saver", "e-Card"),
   * atau label rekening tersamar dengan empat digit terakhir untuk BCA
   * (mis. "Rekening Tahapan •••• 1234").
   */
  account?: string;
  /** Empat digit terakhir kartu kredit, bila tercantum di berkas. Nomor lengkap tidak pernah disimpan. */
  cardLast4?: string;
  /** Metadata tagihan kartu kredit; keberadaannya menandai blok kartu kredit. */
  billing?: BillingInfo;
  period?: StatementPeriod;
  openingBalance?: Money;
  closingBalance?: Money;
  totals?: StatementTotals;
  rows: Row[];
  /** Peringatan yang muncul saat membaca isi laporan. */
  warnings: Warning[];
}

export type ImportStatus = 'ok' | 'warning' | 'locked' | 'scan' | 'invalid' | 'unknown';

export interface ImportResult {
  fileName: string;
  status: ImportStatus;
  statements: Statement[];
  warnings: Warning[];
  pageCount?: number;
  /** SHA-256 heksadesimal dari byte berkas asli (sidik isi untuk impor ulang). */
  fingerprint?: string;
  /** SHA-256 heksadesimal dari teks terekstrak tiap halaman (untuk memeriksa kecocokan PDF pilihan ulang). */
  pageFingerprints?: string[];
}

export interface TextRun {
  text: string;
  x: number;
  width: number;
}

export interface TextLine {
  /** Koordinat vertikal PDF (semakin besar semakin ke atas). Baris diurutkan dari atas. */
  y: number;
  text: string;
  runs: TextRun[];
}

export interface Page {
  number: number;
  width: number;
  height: number;
  lines: TextLine[];
}
