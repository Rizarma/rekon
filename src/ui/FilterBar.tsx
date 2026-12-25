import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import { formatMonthLabel } from './format';
import type { FilterOptions, FilterState } from './filters';
import { SySelect, type SySelectOption } from './SySelect';

export interface FilterBarProps {
  filters: FilterState;
  options: FilterOptions;
  disabled?: boolean;
  onChange: (next: FilterState) => void;
  onClearProject: () => void;
  /** Optional extra filter (e.g. transaction type) rendered after the Project tag. */
  extraFilter?: ReactNode;
  /** Optional trailing controls rendered at the end of the same toolbar row (status, actions). */
  trailing?: ReactNode;
}

/** Shared filters: Month, Currency, and Project tag. */
export function FilterBar({
  filters,
  options,
  disabled = false,
  onChange,
  onClearProject,
  extraFilter,
  trailing,
}: FilterBarProps) {
  const monthIndex = filters.month ? options.months.indexOf(filters.month) : -1;
  const previousMonth = monthIndex > 0 ? options.months[monthIndex - 1] : undefined;
  const nextMonth =
    monthIndex >= 0 && monthIndex < options.months.length - 1
      ? options.months[monthIndex + 1]
      : undefined;
  const monthOptions: SySelectOption[] =
    options.months.length === 0
      ? [{ value: '', label: 'No data yet' }]
      : options.months.map((month) => ({ value: month, label: formatMonthLabel(month) }));
  const currencyOptions = options.currencies.map((currency) => ({
    value: currency,
    label: currency,
  }));
  const projectOptions: SySelectOption[] = [
    { value: 'semua', label: 'All transactions' },
    { value: 'tanpa', label: 'No project tag' },
    ...options.projectTags.map((tag) => ({ value: tag, label: tag })),
  ];

  return (
    <div className="filter-bar sy-filterbar" role="group" aria-label="View filters">
      <div className="filter-month">
        <label className="sr-only" htmlFor="filter-month">
          Month
        </label>
        <div className="month-stepper">
          <button
            type="button"
            className="month-step"
            aria-label={
              previousMonth
                ? `Previous month: ${formatMonthLabel(previousMonth)}`
                : 'Previous month'
            }
            disabled={disabled || !previousMonth}
            onClick={() => previousMonth && onChange({ ...filters, month: previousMonth })}
          >
            <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
          </button>
          <span className="sy-select-wrap month-stepper__select">
            <SySelect
              id="filter-month"
              value={filters.month ?? ''}
              options={monthOptions}
              disabled={disabled}
              onChange={(month) => onChange({ ...filters, month: month || null })}
            />
          </span>
          <button
            type="button"
            className="month-step"
            aria-label={nextMonth ? `Next month: ${formatMonthLabel(nextMonth)}` : 'Next month'}
            disabled={disabled || !nextMonth}
            onClick={() => nextMonth && onChange({ ...filters, month: nextMonth })}
          >
            <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>

      <span className="sy-select-wrap filter-currency">
        <label className="sr-only" htmlFor="filter-currency">
          Currency
        </label>
        <SySelect
          id="filter-currency"
          value={filters.currency}
          options={currencyOptions}
          disabled={disabled}
          onChange={(currency) => onChange({ ...filters, currency })}
        />
      </span>

      <span className="sy-select-wrap filter-project">
        <label className="sr-only" htmlFor="filter-project">
          Project tag
        </label>
        <SySelect
          id="filter-project"
          value={filters.project}
          options={projectOptions}
          disabled={disabled}
          onChange={(project) => onChange({ ...filters, project })}
          filterable
          filterLabel="Filter project tags"
          emptyLabel="No matching project tags"
        />
      </span>

      {filters.project !== 'semua' && (
        <button type="button" className="filter-clear" onClick={onClearProject} disabled={disabled}>
          Clear project filter
        </button>
      )}
      {extraFilter}
      {trailing}
    </div>
  );
}
