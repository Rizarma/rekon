import { formatMonthLabel } from './format';
import type { FilterOptions, FilterState } from './filters';

export interface FilterBarProps {
  filters: FilterState;
  options: FilterOptions;
  disabled?: boolean;
  onChange: (next: FilterState) => void;
  onClearProject: () => void;
}

/** Shared filters: Month, Currency, and Project tag. */
export function FilterBar({
  filters,
  options,
  disabled = false,
  onChange,
  onClearProject,
}: FilterBarProps) {
  const monthIndex = filters.month ? options.months.indexOf(filters.month) : -1;
  const previousMonth = monthIndex > 0 ? options.months[monthIndex - 1] : undefined;
  const nextMonth =
    monthIndex >= 0 && monthIndex < options.months.length - 1
      ? options.months[monthIndex + 1]
      : undefined;

  return (
    <div className="filter-bar sy-filterbar" role="group" aria-label="View filters">
      <div className="filter-field filter-field-month sy-filter-field">
        <label className="sy-filter-label" htmlFor="filter-month">
          Month
        </label>
        <div className="month-stepper">
          <button
            type="button"
            className="btn-ghost month-step sy-btn sy-btn--small sy-btn--ghost"
            aria-label="Previous month"
            disabled={disabled || !previousMonth}
            onClick={() => previousMonth && onChange({ ...filters, month: previousMonth })}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <span className="sy-select-wrap">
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
            className="btn-ghost month-step sy-btn sy-btn--small sy-btn--ghost"
            aria-label="Next month"
            disabled={disabled || !nextMonth}
            onClick={() => nextMonth && onChange({ ...filters, month: nextMonth })}
          >
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
      <div className="filter-field sy-filter-field">
        <label className="sy-filter-label" htmlFor="filter-currency">
          Currency
        </label>
        <span className="sy-select-wrap">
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
      </div>
      <div className="filter-field filter-field-project sy-filter-field">
        <label className="sy-filter-label" htmlFor="filter-project">
          Project tag
        </label>
        <span className="sy-select-wrap">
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
          <button
            type="button"
            className="btn-ghost filter-clear sy-btn sy-btn--small sy-btn--ghost"
            onClick={onClearProject}
            disabled={disabled}
          >
            Clear project filter
          </button>
        )}
      </div>
    </div>
  );
}
