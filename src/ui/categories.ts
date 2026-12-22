import type { CategorySource } from '../analysis/categories';

export const CATEGORY_LABELS: Record<string, string> = {
  'makan-minum': 'Food & dining',
  transportasi: 'Transport',
  'belanja-harian': 'Everyday shopping',
  'rumah-tagihan': 'Home & bills',
  langganan: 'Subscriptions',
  kesehatan: 'Health',
  pendidikan: 'Education',
  hiburan: 'Entertainment',
  'biaya-administrasi': 'Admin fees',
  lainnya: 'Other',
};

export function categoryLabel(categoryId: string, fallback = 'Other'): string {
  return CATEGORY_LABELS[categoryId] ?? fallback;
}

export function categorySourceLabel(source: CategorySource): string {
  if (source === 'correction') return 'Transaction correction';
  if (source === 'merchant-rule') return 'Merchant rule';
  return 'Default';
}
