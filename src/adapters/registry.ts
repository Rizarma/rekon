import type { Page, Statement } from '../model';

type VariantDetection =
  { status: 'variant'; variant: string } | { status: 'ambiguous'; variants: string[] };

/**
 * Satu adapter mewakili satu varian laporan: mendeteksi kecocokan dari isi PDF,
 * memastikan variannya, lalu menghasilkan struktur Statement yang sama.
 */
export interface StatementAdapter {
  readonly id: string;
  readonly label: string;
  matches(pages: Page[]): boolean;
  detectVariant(pages: Page[]): VariantDetection;
  parse(pages: Page[]): Statement[];
}

type AdapterSelection =
  | { status: 'matched'; adapter: StatementAdapter; variant: string }
  | { status: 'none' }
  | { status: 'ambiguous'; labels: string[]; variants: string[] };

/**
 * Memilih tepat satu adapter dari daftar terdaftar berdasarkan isi halaman.
 * Bila tidak ada yang cocok, hasilnya `none`. Bila lebih dari satu adapter cocok
 * atau satu adapter menemukan varian yang bertentangan, hasilnya `ambiguous`
 * agar pemanggil melewati berkas tanpa menebak.
 */
export function selectAdapter(
  adapters: readonly StatementAdapter[],
  pages: Page[],
): AdapterSelection {
  const matched = adapters.filter((adapter) => adapter.matches(pages));
  if (matched.length === 0) return { status: 'none' };
  if (matched.length > 1) {
    const labels = [...new Set(matched.map((adapter) => adapter.label))];
    if (labels.length === 1) {
      // Beberapa adapter dengan penyedia sama mewakili varian berbeda: kumpulkan nama variannya.
      const variants = new Set<string>();
      for (const adapter of matched) {
        const detection = adapter.detectVariant(pages);
        if (detection.status === 'ambiguous') {
          for (const variant of detection.variants) variants.add(variant);
        } else {
          variants.add(detection.variant);
        }
      }
      return { status: 'ambiguous', labels, variants: [...variants] };
    }
    return { status: 'ambiguous', labels, variants: [] };
  }
  const adapter = matched[0];
  if (!adapter) return { status: 'none' };
  const detection = adapter.detectVariant(pages);
  if (detection.status === 'ambiguous') {
    return { status: 'ambiguous', labels: [adapter.label], variants: detection.variants };
  }
  return { status: 'matched', adapter, variant: detection.variant };
}
