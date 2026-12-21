export interface FixtureRun {
  text: string;
  x: number;
  y: number;
  size?: number;
}

export interface FixturePage {
  runs: FixtureRun[];
  width?: number;
  height?: number;
}

export interface FixtureEncryptOptions {
  userPassword: string;
  ownerPassword?: string;
}

export interface FixturePdfOptions {
  encrypt?: FixtureEncryptOptions;
}

export interface FixtureBcaOptions {
  currency?: string;
  closingBalance?: string;
  omitBalances?: boolean;
  encrypt?: FixtureEncryptOptions;
}

export interface FixtureTahapanFooter {
  opening?: string;
  credit?: string;
  debit?: string;
  closing?: string;
  count?: number;
}

export interface FixtureTahapanOptions {
  currency?: string;
  period?: string | null;
  /** Periode khusus halaman kedua; jika tidak diisi memakai period. */
  periodPage2?: string | null;
  omitBalances?: boolean;
  footer?: FixtureTahapanFooter;
  encrypt?: FixtureEncryptOptions;
  /** Menambahkan penanda varian lain agar isi tidak menunjuk satu varian pasti. */
  ambiguousVariant?: boolean;
  /** Menambahkan baris lanjutan keterangan transaksi pada halaman pertama. */
  continuationText?: string;
}

export interface FixtureSeaBankFooter {
  opening?: string;
  credit?: string;
  debit?: string;
  closing?: string;
  count?: number;
}

export interface FixtureSeaBankOptions {
  currency?: string;
  period?: string | null;
  closingBalance?: string;
  omitBalances?: boolean;
  swappedColumns?: boolean;
  footer?: FixtureSeaBankFooter;
}

export interface FixtureJeniusMismatch {
  account: string;
  currency: string;
  closing: string;
}

export interface FixtureJeniusOptions {
  format?: 'lama' | 'baru';
  mismatch?: FixtureJeniusMismatch | null;
  ambiguous?: boolean;
  includeSgd?: boolean;
  /** Menambahkan baris ringkasan "Kartu Kredit Tertaut · IDR" di dalam Ringkasan Portofolio. */
  summaryWithLinkedCard?: boolean;
}

export interface FixtureJeniusCardOptions {
  rollover?: boolean;
  includeOctoberPurchase?: boolean;
  includeOutOfPeriodRow?: boolean;
  repaymentOnly?: boolean;
  noInterestFee?: boolean;
  omitBalances?: boolean;
  hideCardTail?: boolean;
  omitMetaDates?: boolean;
  omitRate?: boolean;
  mismatchClosing?: string | null;
  mismatchDebitTotal?: string | null;
  /** Melunasi melebihi tagihan sehingga Tagihan Baru negatif (lebih bayar). */
  overpay?: boolean;
  /** Menambahkan baris Tagihan Sebelumnya kedua dengan nilai berbeda. */
  conflictingOpening?: string;
  /** Mengulang Ringkasan Tagihan di halaman pertama dan kedua. */
  repeatSummary?: boolean;
}

export interface FixtureGoPayOptions {
  omitOneId?: boolean;
  omitBalances?: boolean;
  mismatchClosing?: string | null;
  mismatchTotalMasuk?: string | null;
  mismatchCount?: string | null;
  /** Jam, metode, dan nominal baris pertama berada di baris lanjutan terpisah. */
  splitFieldsForFirstRow?: boolean;
  /** Menambahkan baris prosa setelah ID transaksi baris pertama. */
  proseAfterId?: boolean;
  /** Mengulang heading "Dompet : GoPay Saldo" di halaman kedua. */
  repeatBlockHeadingOnPage2?: boolean;
}

export interface FixtureGojekOptions {
  empty?: boolean;
  sparseOrder?: boolean;
  currency?: string;
  mismatchCount?: string | null;
  mismatchTotal?: string | null;
  /** Menghilangkan pemisah "PESANAN n" sehingga batas pesanan hanya dari No. Pesanan. */
  omitOrderSeparators?: boolean;
  /** Memotong No. Pesanan pertama setelah tanggal tanpa tanda hubung. */
  numberSplitWithoutHyphen?: boolean;
  /** Akhiran zona waktu (WIB/WITA/WIT) pada baris Waktu. */
  timeZone?: string;
}

export function buildPdf(pages: FixturePage[], options?: FixturePdfOptions): Uint8Array;
export function buildBcaStatementPdf(options?: FixtureBcaOptions): Uint8Array;
export function buildTahapanStatementPdf(options?: FixtureTahapanOptions): Uint8Array;
export function buildSeaBankStatementPdf(options?: FixtureSeaBankOptions): Uint8Array;
export function buildAmbiguousBankPdf(): Uint8Array;
export function buildForeignBankPdf(): Uint8Array;
export function buildImageOnlyPdf(): Uint8Array;
export function buildOverflowStatementPdf(): Uint8Array;
export function buildJeniusStatementPdf(options?: FixtureJeniusOptions): Uint8Array;
export function buildJeniusCreditCardPdf(options?: FixtureJeniusCardOptions): Uint8Array;
export function buildGoPayStatementPdf(options?: FixtureGoPayOptions): Uint8Array;
export function buildGojekOrderHistoryPdf(options?: FixtureGojekOptions): Uint8Array;
