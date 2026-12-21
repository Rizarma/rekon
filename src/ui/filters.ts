import type { CanonicalEvent } from '../analysis/events';
import { allProjectTagNames, usedProjectTags } from '../analysis/categories';
import type { OwnershipAnalysis } from '../analysis/ownership';
import type { Rules } from '../store';

export interface FilterState {
  month: string | null;
  currency: string;
  project: 'semua' | 'tanpa' | (string & {});
}

export interface FilterOptions {
  months: string[];
  currencies: string[];
  projectTags: string[];
}

export const DEFAULT_FILTERS: FilterState = {
  month: null,
  currency: 'IDR',
  project: 'semua',
};

export function buildFilterOptions(
  events: readonly CanonicalEvent[],
  rules: Rules,
  ownership: OwnershipAnalysis,
): FilterOptions {
  const months = [
    ...new Set(events.map((event) => event.date.slice(0, 7)).filter((month) => month.length === 7)),
  ].sort();
  const currencySet = new Set(events.map((event) => event.amount.currency));
  const currencies = ['IDR', ...[...currencySet].filter((currency) => currency !== 'IDR').sort()];
  const used = usedProjectTags(events, rules, ownership);
  const registry = allProjectTagNames(rules);
  const projectTags = [
    ...used,
    ...registry.filter(
      (name) => !used.some((usedName) => usedName.toUpperCase() === name.toUpperCase()),
    ),
  ];
  return { months, currencies, projectTags };
}

export function normalizeFilters(filters: FilterState, options: FilterOptions): FilterState {
  const month =
    filters.month && options.months.includes(filters.month)
      ? filters.month
      : (options.months[options.months.length - 1] ?? null);
  const currency = options.currencies.includes(filters.currency) ? filters.currency : 'IDR';
  const project =
    filters.project === 'semua' ||
    filters.project === 'tanpa' ||
    options.projectTags.includes(filters.project)
      ? filters.project
      : 'semua';
  return { month, currency, project };
}
