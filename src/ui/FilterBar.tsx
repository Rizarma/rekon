import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import { formatMonthLabel } from './format';
import type { FilterOptions, FilterState } from './filters';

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
            <select
              id="filter-month"
              className="sy-select"
              value={filters.month ?? ''}
              disabled={disabled}
              onChange={(event) => onChange({ ...filters, month: event.target.value || null })}
            >
              {options.months.length === 0 && <option value="">No data yet</option>}
              {options.months.map((month) => (
                <option key={month} value={month}>
                  {formatMonthLabel(month)}
                </option>
              ))}
            </select>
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
        <select
          id="filter-currency"
          className="sy-select"
          value={filters.currency}
          disabled={disabled}
          onChange={(event) => onChange({ ...filters, currency: event.target.value })}
        >
          {options.currencies.map((currency) => (
            <option key={currency} value={currency}>
              {currency}
            </option>
          ))}
        </select>
      </span>

      <span className="sy-select-wrap filter-project">
        <label className="sr-only" htmlFor="filter-project">
          Project tag
        </label>
        <select
          id="filter-project"
          className="sy-select"
          value={filters.project}
          disabled={disabled}
          onChange={(event) => onChange({ ...filters, project: event.target.value })}
        >
          <option value="semua">All transactions</option>
          <option value="tanpa">No project tag</option>
          {options.projectTags.map((tag) => (
            <option key={tag} value={tag}>
              {tag}
            </option>
          ))}
        </select>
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
