import type { Page, Statement } from '../model';
import type { StatementAdapter } from './registry';
import {
  detectJeniusVariant,
  hasJeniusNewHeader,
  parseJenius,
  type JeniusVariantDetection,
} from './jenius-shared';

/** Laporan rekening Jenius susunan baru: blok `Subrekening · XXX` dan kolom Nominal bertanda (+/-). */
export function isJeniusNewStatement(pages: Page[]): boolean {
  return hasJeniusNewHeader(pages);
}

export function detectJeniusNewVariant(pages: Page[]): JeniusVariantDetection {
  return detectJeniusVariant(pages, 'format-baru');
}

export function parseNew(pages: Page[]): Statement[] {
  return parseJenius(pages, 'format-baru');
}

export const jeniusNewAdapter: StatementAdapter = {
  id: 'jenius-rekening-format-baru',
  label: 'Jenius',
  matches: isJeniusNewStatement,
  detectVariant: detectJeniusNewVariant,
  parse: parseNew,
};
