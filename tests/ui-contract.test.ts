import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { renderPdfPageToCanvas } from '../src/pdf';
import { buildBcaStatementPdf } from './support/pdf-fixture.mjs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findRuleBody(selector: string): string {
  const match = new RegExp(`(?:^|\\n)${escapeRegExp(selector)}\\s*\\{`).exec(css);
  expect(match, `rule ${selector} harus ada`).not.toBeNull();
  const open = css.indexOf('{', match?.index ?? 0);
  const close = css.indexOf('}', open);
  expect(open).toBeGreaterThanOrEqual(0);
  expect(close).toBeGreaterThan(open);
  return css.slice(open + 1, close);
}

describe('Kontrak CSS state dan ukuran font', () => {
  it('menyediakan state hover/active yang sebelumnya terlewat', () => {
    for (const selector of [
      '.btn-ghost:active',
      '.check:hover',
      '.storage-details summary:hover',
      '.storage-details summary:active',
      '.dialog-hint-matched',
    ]) {
      expect(css, `${selector} harus didefinisikan`).toMatch(
        new RegExp(`${escapeRegExp(selector)}[^\\n{]*\\{`),
      );
    }
    expect(findRuleBody('.btn-ghost:active:not(:disabled)')).toMatch(/background:/);
  });

  it('menjaga tag, metode, ID, dan tombol halaman sumber minimal 0.75rem', () => {
    for (const selector of ['.entry-tag', '.method-tag', '.id-sub', '.source-page-btn']) {
      const body = findRuleBody(selector);
      const match = /font-size:\s*([\d.]+)rem/.exec(body);
      expect(match, `${selector} harus punya font-size rem`).not.toBeNull();
      expect(Number(match?.[1]), `${selector} minimal 0.75rem`).toBeGreaterThanOrEqual(0.75);
    }
  });
});

describe('renderPdfPageToCanvas', () => {
  it('tidak me-detach buffer asli milik pemanggil saat PDF.js memuat salinan', async () => {
    const bytes = buildBcaStatementPdf();
    const original = new Uint8Array(bytes.byteLength);
    original.set(bytes);
    const buffer = original.buffer;
    const canvas = {} as HTMLCanvasElement;
    const spies = [
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
    ];
    try {
      await expect(renderPdfPageToCanvas(buffer, 99, canvas, 300)).rejects.toBeDefined();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(buffer.byteLength).toBe(original.byteLength);
    expect(new Uint8Array(buffer)).toEqual(original);
  });
});
