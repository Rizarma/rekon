import type { Page, TextLine } from '../model';

/**
 * Menandai apakah baris berada di area header (di atas header kolom tabel)
 * atau area footer di bagian bawah halaman, bukan di tubuh tabel transaksi.
 */
export function isPageFurnitureLine(
  page: Page,
  line: TextLine,
  tableTopY: number | undefined,
): boolean {
  if (tableTopY !== undefined && line.y > tableTopY) return true;
  return line.y < page.height * 0.12;
}

/**
 * Mengumpulkan teks baris header/footer yang berulang pada >= 2 halaman agar
 * tidak ikut terbaca sebagai lanjutan keterangan transaksi. Baris di tubuh
 * tabel (mis. nama biller VA, nomor tujuan, atau nama penerima yang muncul di
 * beberapa halaman) tidak pernah dimasukkan.
 */
export function findRepeatedPageFurnitureTexts(
  pages: readonly Page[],
  isColumnHeader: (line: TextLine) => boolean,
  isDatedLine: (normalizedText: string) => boolean,
): Set<string> {
  const pagesByText = new Map<string, Set<number>>();
  pages.forEach((page, pageIndex) => {
    const headerLines = page.lines.filter(isColumnHeader);
    const tableTopY =
      headerLines.length > 0 ? Math.max(...headerLines.map((line) => line.y)) : undefined;
    for (const line of page.lines) {
      if (!isPageFurnitureLine(page, line, tableTopY)) continue;
      const normalized = line.text.replace(/\s+/g, ' ').trim();
      if (!normalized) continue;
      if (isDatedLine(normalized)) continue;
      let pageSet = pagesByText.get(normalized);
      if (!pageSet) {
        pageSet = new Set<number>();
        pagesByText.set(normalized, pageSet);
      }
      pageSet.add(pageIndex);
    }
  });
  const repeated = new Set<string>();
  for (const [text, pageSet] of pagesByText) {
    if (pageSet.size >= 2) repeated.add(text);
  }
  return repeated;
}
