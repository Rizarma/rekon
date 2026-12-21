import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { sha256Hex } from '../src/sha256';

function reference(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

describe('sha256Hex (fallback sinkron)', () => {
  it('cocok dengan vektor uji SHA-256 standar', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('The quick brown fox jumps over the lazy dog')).toBe(
      'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592',
    );
  });

  it('menerima byte dan input panjang multi-blok dengan hasil sama seperti node:crypto', () => {
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe(sha256Hex('abc'));
    for (const length of [55, 56, 63, 64, 65, 1000, 4097]) {
      const text = 'a'.repeat(length);
      expect(sha256Hex(text)).toBe(reference(text));
    }
    const bytes = new Uint8Array(200);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = (index * 37) % 256;
    expect(sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
  });
});
