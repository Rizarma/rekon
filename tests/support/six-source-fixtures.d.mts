export interface FixtureRow {
  date: string;
  description: string;
  minor: number;
}

export interface BcaFixtureOptions {
  periodLabel: string;
  openingMinor: number;
  rows: FixtureRow[];
  closingOverrideMinor?: number;
  fileName?: string;
}

export interface SeaBankFixtureOptions {
  openingMinor: number;
  rows: FixtureRow[];
  closingOverrideMinor?: number;
}

export interface JeniusBlock {
  account: string;
  currency: string;
  openingMinor: number;
  rows: FixtureRow[];
  closingOverrideMinor?: number;
}

export interface JeniusFixtureOptions {
  format: 'lama' | 'baru';
  periodLabel?: string;
  blocks: JeniusBlock[];
}

export interface JeniusCardRow {
  date: string;
  postedDate?: string;
  description: string;
  minor: number;
}

export interface JeniusCardFixtureOptions {
  titleMonth: string;
  statementDate: string;
  dueDate: string;
  openingMinor: number;
  closingMinor: number;
  rows: JeniusCardRow[];
  closingOverrideForSummary?: number;
}

export interface GoPayRow {
  date: string;
  time: string;
  method: string;
  description: string;
  minor: number;
  id: string;
}

export interface GoPayFixtureOptions {
  account: string;
  periodLabel?: string;
  openingMinor: number;
  rows: GoPayRow[];
  closingOverrideMinor?: number;
}

export interface GojekOrder {
  date: string;
  time: string;
  service: string;
  method: string;
  description: string;
  totalMinor: number;
  externalId: string;
}

export interface GojekFixtureOptions {
  orders: GojekOrder[];
  periodLabel?: string;
}

export function buildBcaFixture(options: BcaFixtureOptions): Uint8Array;
export function buildSeaBankFixture(options: SeaBankFixtureOptions): Uint8Array;
export function buildJeniusFixture(options: JeniusFixtureOptions): Uint8Array;
export function buildJeniusCardFixture(options: JeniusCardFixtureOptions): Uint8Array;
export function buildGoPayFixture(options: GoPayFixtureOptions): Uint8Array;
export function buildGojekFixture(options: GojekFixtureOptions): Uint8Array;
