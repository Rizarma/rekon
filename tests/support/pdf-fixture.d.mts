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
  omitBalances?: boolean;
  footer?: FixtureTahapanFooter;
  encrypt?: FixtureEncryptOptions;
}

export function buildPdf(pages: FixturePage[], options?: FixturePdfOptions): Uint8Array;
export function buildBcaStatementPdf(options?: FixtureBcaOptions): Uint8Array;
export function buildTahapanStatementPdf(options?: FixtureTahapanOptions): Uint8Array;
export function buildForeignBankPdf(): Uint8Array;
export function buildImageOnlyPdf(): Uint8Array;
