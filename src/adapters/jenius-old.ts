import type { Page, Statement } from '../model';
import type { StatementAdapter } from './registry';
import {
  detectJeniusVariant,
  hasJeniusOldHeader,
  parseJenius,
  type JeniusVariantDetection,
} from './jenius-shared';

/** Laporan rekening Jenius susunan lama: kolom Debit/Kredit terpisah dan `Mata Uang : XXX` per blok. */
export function isJeniusOldStatement(pages: Page[]): boolean {
  return hasJeniusOldHeader(pages);
}

export function detectJeniusOldVariant(pages: Page[]): JeniusVariantDetection {
  return detectJeniusVariant(pages, 'format-lama');
}

export function parseOld(pages: Page[]): Statement[] {
  return parseJenius(pages, 'format-lama');
}

export const jeniusOldAdapter: StatementAdapter = {
  id: 'jenius-rekening-format-lama',
  label: 'Jenius',
  matches: isJeniusOldStatement,
  detectVariant: detectJeniusOldVariant,
  parse: parseOld,
};
