/**
 * Menggabungkan entri hasil muat tersimpan dengan entri yang sudah ada di memori
 * (mis. impor yang selesai saat pemuatan masih berjalan). Entri di memori
 * dipertahankan dan tidak ditimpa oleh data lama dengan kunci yang sama.
 */
export function mergeEntriesByKey<T extends { key: string }>(
  loaded: readonly T[],
  existing: readonly T[],
): T[] {
  const existingKeys = new Set(existing.map((entry) => entry.key));
  return [...loaded.filter((entry) => !existingKeys.has(entry.key)), ...existing];
}
