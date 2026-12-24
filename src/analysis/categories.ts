import type { CanonicalEvent } from './events';
import type { OwnershipAnalysis } from './ownership';
import type { MerchantRuleRecord, Rules } from '../store';

export interface BuiltInCategory {
  id: string;
  name: string;
}

export const BUILT_IN_CATEGORIES: readonly BuiltInCategory[] = [
  { id: 'makan-minum', name: 'Makan & minum' },
  { id: 'belanja-harian', name: 'Belanja harian' },
  { id: 'transportasi', name: 'Transportasi' },
  { id: 'rumah-tagihan', name: 'Rumah & tagihan' },
  { id: 'langganan', name: 'Langganan' },
  { id: 'kesehatan', name: 'Kesehatan' },
  { id: 'pendidikan', name: 'Pendidikan' },
  { id: 'hiburan', name: 'Hiburan' },
  { id: 'biaya-administrasi', name: 'Biaya administrasi' },
  { id: 'lainnya', name: 'Lainnya' },
];

export type CategorySource = 'correction' | 'merchant-rule' | 'default';

export interface CategoryResolution {
  categoryId: string;
  categoryName: string;
  source: CategorySource;
  sourceLabel: 'Koreksi transaksi' | 'Aturan merchant' | 'Bawaan';
  merchantRuleId?: string;
}

const CATEGORY_IDS = new Set(BUILT_IN_CATEGORIES.map((category) => category.id));

export function categoryName(id: string): string | undefined {
  return BUILT_IN_CATEGORIES.find((category) => category.id === id)?.name;
}

function normalizedText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function textForMatching(event: CanonicalEvent): string {
  return [event.description, event.matchedOrder?.merchant, event.row.service]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
}

export function defaultCategoryFor(event: CanonicalEvent): string {
  if (
    event.entryType === 'fee' ||
    /\b(?:BIAYA\s+ADMIN|ADMINISTRASI|DENDA|MATERAI|FEE)\b/i.test(event.description)
  ) {
    return 'biaya-administrasi';
  }
  const text = textForMatching(event);
  if (
    /\b(?:GORIDE|GOCAR|GOSEND|GOCORP|GRAB|TAKSI|TAXI|KRL|MRT|LRT|BUS|ANGKOT|BENSIN|PARKIR|TOL|TRANSPORTASI|TRANSPORT)\b/.test(
      text,
    )
  ) {
    return 'transportasi';
  }
  if (
    /\b(?:LANGGANAN|SUBSCRIPTION|SPOTIFY|NETFLIX|YOUTUBE|APPLE\.COM|GOOGLE|OPENAI|CLOUDFLARE|DIGITALOCEAN|HOSTING|DOMAIN|ICLOUD)\b/.test(
      text,
    )
  ) {
    return 'langganan';
  }
  if (/\b(?:LISTRIK|PLN|PDAM|AIR|INTERNET|PULSA|TELKOM|TAGIHAN|SEWA|KOS|RUMAH|BPJS)\b/.test(text)) {
    return 'rumah-tagihan';
  }
  if (/\b(?:DOKTER|RUMAH\s+SAKIT|RS|APOTEK|OBAT|KLINIK|KESEHATAN)\b/.test(text)) {
    return 'kesehatan';
  }
  if (/\b(?:SEKOLAH|KULIAH|KURSUS|BUKU|PENDIDIKAN|SPP)\b/.test(text)) {
    return 'pendidikan';
  }
  if (/\b(?:BIOSKOP|FILM|GAME|HIBURAN|KONSER|TIKET)\b/.test(text)) {
    return 'hiburan';
  }
  if (
    /\b(?:INDOMARET|ALFAMART|SUPERMARKET|MINIMARKET|TOKOPEDIA|SHOPEE|BELANJA|PASAR|MARKET)\b/.test(
      text,
    )
  ) {
    return 'belanja-harian';
  }
  if (
    /\b(?:GOFOOD|MAKAN|KOPI|CAFE|RESTORAN|RESTAURANT|WARUNG|BAKMI|NASI|FOOD|KULINER|COFFEE|RESTO)\b/.test(
      text,
    )
  ) {
    return 'makan-minum';
  }
  return 'lainnya';
}

const BCA_EBANKING_PREFIX =
  /^(?:TRSF\s+E-BANKING\s+(?:DB|CR)\s+)?\d{4}\/(?:FTFVA|FTSCY|FTCBS)\/[A-Z0-9]+\s+/i;

export function merchantLabelFor(event: CanonicalEvent): string | null {
  if (event.matchedOrder?.merchant) {
    const matched = normalizedText(event.matchedOrder.merchant);
    if (matched) return matched;
  }
  const raw = normalizedText(event.description);
  if (!raw) return null;
  const stripped = raw.replace(BCA_EBANKING_PREFIX, '').trim();
  return stripped || raw;
}

export function merchantKeyFor(event: CanonicalEvent): string | null {
  const label = merchantLabelFor(event);
  return label ? label.toUpperCase() : null;
}

function merchantRuleForEvent(rules: Rules, event: CanonicalEvent): MerchantRuleRecord | undefined {
  const key = merchantKeyFor(event);
  if (!key) return undefined;
  return (rules.merchantRules ?? []).find((rule) => rule.merchantKey === key);
}

export function resolveCategory(event: CanonicalEvent, rules: Rules): CategoryResolution {
  const corrected = rules.categoryCorrections?.[event.id];
  if (corrected && CATEGORY_IDS.has(corrected)) {
    return {
      categoryId: corrected,
      categoryName: categoryName(corrected) ?? 'Lainnya',
      source: 'correction',
      sourceLabel: 'Koreksi transaksi',
    };
  }
  const merchantRule = merchantRuleForEvent(rules, event);
  if (merchantRule && CATEGORY_IDS.has(merchantRule.categoryId)) {
    return {
      categoryId: merchantRule.categoryId,
      categoryName: categoryName(merchantRule.categoryId) ?? 'Lainnya',
      source: 'merchant-rule',
      sourceLabel: 'Aturan merchant',
      merchantRuleId: merchantRule.id,
    };
  }
  const fallback = defaultCategoryFor(event);
  return {
    categoryId: fallback,
    categoryName: categoryName(fallback) ?? 'Lainnya',
    source: 'default',
    sourceLabel: 'Bawaan',
  };
}

export function saveCategoryCorrection(rules: Rules, eventId: string, categoryId: string): Rules {
  if (!CATEGORY_IDS.has(categoryId)) return rules;
  return {
    ...rules,
    categoryCorrections: { ...(rules.categoryCorrections ?? {}), [eventId]: categoryId },
  };
}

export function removeCategoryCorrection(rules: Rules, eventId: string): Rules {
  const next = { ...(rules.categoryCorrections ?? {}) };
  delete next[eventId];
  return { ...rules, categoryCorrections: next };
}

function merchantRuleId(key: string): string {
  const slug = key
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `merchant:${slug || encodeURIComponent(key)}`;
}

export function saveMerchantRule(
  rules: Rules,
  event: CanonicalEvent,
  categoryId: string,
  createdAt: string,
): Rules {
  if (!CATEGORY_IDS.has(categoryId)) return rules;
  const key = merchantKeyFor(event);
  const label = merchantLabelFor(event);
  if (!key || !label) return rules;
  const existing = (rules.merchantRules ?? []).find((rule) => rule.merchantKey === key);
  const record: MerchantRuleRecord = {
    id: existing?.id ?? merchantRuleId(key),
    merchantKey: key,
    merchantLabel: label,
    categoryId,
    createdAt,
  };
  const merchantRules = [...(rules.merchantRules ?? [])];
  const index = merchantRules.findIndex((rule) => rule.merchantKey === key);
  if (index >= 0) merchantRules[index] = record;
  else merchantRules.push(record);
  return {
    ...rules,
    merchantRules,
    categoryCorrections: removeCategoryCorrection(rules, event.id).categoryCorrections,
  };
}

export function removeMerchantRule(rules: Rules, ruleId: string): Rules {
  return {
    ...rules,
    merchantRules: (rules.merchantRules ?? []).filter((rule) => rule.id !== ruleId),
  };
}

export function countMerchantRuleUsage(
  events: readonly CanonicalEvent[],
  rules: Rules,
  ownership: OwnershipAnalysis,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) {
    if (ownership.classifications[event.id] !== 'expense') continue;
    const resolved = resolveCategory(event, rules);
    if (resolved.source !== 'merchant-rule' || !resolved.merchantRuleId) continue;
    counts[resolved.merchantRuleId] = (counts[resolved.merchantRuleId] ?? 0) + 1;
  }
  return counts;
}

export function otherMerchantTransactionCount(
  events: readonly CanonicalEvent[],
  rules: Rules,
  ownership: OwnershipAnalysis,
  target: CanonicalEvent,
): number {
  const key = merchantKeyFor(target);
  if (!key) return 0;
  let count = 0;
  for (const event of events) {
    if (event.id === target.id) continue;
    if (ownership.classifications[event.id] !== 'expense') continue;
    if (merchantKeyFor(event) !== key) continue;
    if (rules.categoryCorrections?.[event.id]) continue;
    count += 1;
  }
  return count;
}

export function normalizeProjectTagName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 32);
}

export function projectTagFor(rules: Rules, eventId: string): string | undefined {
  const value = rules.projectTags?.[eventId];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function allProjectTagNames(rules: Rules): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string): void => {
    const name = normalizeProjectTagName(raw);
    if (!name) return;
    const key = name.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };
  for (const name of rules.projectTagNames ?? []) add(name);
  for (const name of Object.values(rules.projectTags ?? {})) add(name);
  return names;
}

export function withProjectTag(rules: Rules, eventId: string, rawName: string | null): Rules {
  if (rawName === null || !normalizeProjectTagName(rawName)) {
    const nextTags = { ...(rules.projectTags ?? {}) };
    delete nextTags[eventId];
    return { ...rules, projectTags: nextTags };
  }
  const wanted = normalizeProjectTagName(rawName);
  const existing = allProjectTagNames(rules).find(
    (name) => name.toUpperCase() === wanted.toUpperCase(),
  );
  const canonical = existing ?? wanted;
  const registry = [...(rules.projectTagNames ?? [])];
  if (!registry.some((name) => name.toUpperCase() === canonical.toUpperCase())) {
    registry.push(canonical);
  }
  return {
    ...rules,
    projectTagNames: registry,
    projectTags: { ...(rules.projectTags ?? {}), [eventId]: canonical },
  };
}

export function saveProjectTag(rules: Rules, eventId: string, rawName: string | null): Rules {
  return withProjectTag(rules, eventId, rawName);
}

export function usedProjectTags(
  events: readonly CanonicalEvent[],
  rules: Rules,
  ownership: OwnershipAnalysis,
): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (ownership.classifications[event.id] !== 'expense') continue;
    const tag = projectTagFor(rules, event.id);
    if (!tag) continue;
    const key = tag.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(tag);
  }
  return names;
}
