import { Popover } from '@base-ui/react/popover';
import { ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { useRef, type ReactNode } from 'react';

import { formatMonthLabel } from './format';
import type { FilterOptions, FilterState } from './filters';
import { SySelect, type SySelectOption } from './SySelect';

export interface FilterBarProps {
  filters: FilterState;
  options: FilterOptions;
  disabled?: boolean;
  onChange: (next: FilterState) => void;
  onClearProject: () => void;
  /** Optional extra filter (e.g. transaction type) rendered after the Tag. */
  extraFilter?: ReactNode;
  /** Whether the optional extra filter currently narrows results (for mobile filter badge). */
  extraFilterActive?: boolean;
  /** Optional trailing controls rendered at the end of the same toolbar row (status, actions). */
  trailing?: ReactNode;
}

/** Shared filters: Month, Currency, and Tag (single-row Popover on mobile to match Home). */
export function FilterBar({
  filters,
  options,
  disabled = false,
  onChange,
  onClearProject,
  extraFilter,
  extraFilterActive = false,
  trailing,
}: FilterBarProps) {
  const containerRef = useRef<HTMLDivElement>(null);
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
    { value: 'semua', label: 'All tags' },
    { value: 'tanpa', label: 'No tag' },
    ...options.projectTags.map((tag) => ({ value: tag, label: tag })),
  ];

  const activeMobileFilterCount =
    (filters.currency !== 'IDR' ? 1 : 0) +
    (filters.project !== 'semua' ? 1 : 0) +
    (extraFilterActive ? 1 : 0);

  return (
    <div
      className="filter-bar sy-filterbar"
      role="group"
      aria-label="View filters"
      ref={containerRef}
    >
      <div className="sy-filterbar__top">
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

        <Popover.Root>
          <Popover.Trigger
            className="sy-filterbar__mobile-trigger"
            data-filtered={activeMobileFilterCount > 0 ? true : undefined}
            aria-label={
              activeMobileFilterCount > 0 ? `Filters, ${activeMobileFilterCount} active` : 'Filters'
            }
            disabled={disabled}
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            <span>
              {activeMobileFilterCount > 0 ? `Filters (${activeMobileFilterCount})` : 'Filters'}
            </span>
          </Popover.Trigger>
          <Popover.Portal container={containerRef}>
            <Popover.Positioner
              className="hp-filters-positioner"
              align="end"
              sideOffset={6}
              collisionPadding={12}
            >
              <Popover.Popup className="hp-filters-popup sy-filterbar-popup">
                <Popover.Title className="sr-only">Filters</Popover.Title>
                <label className="hp-toolbar__filter-label" htmlFor="filter-mobile-currency">
                  Currency
                </label>
                <span className="sy-select-wrap hp-toolbar__select">
                  <SySelect
                    id="filter-mobile-currency"
                    value={filters.currency}
                    options={currencyOptions}
                    disabled={disabled}
                    ariaLabel="Currency"
                    onChange={(currency) => onChange({ ...filters, currency })}
                  />
                </span>
                <label className="hp-toolbar__filter-label" htmlFor="filter-mobile-project">
                  Tag
                </label>
                <span className="sy-select-wrap hp-toolbar__select">
                  <SySelect
                    id="filter-mobile-project"
                    value={filters.project}
                    options={projectOptions}
                    disabled={disabled}
                    ariaLabel="Tag"
                    onChange={(project) => onChange({ ...filters, project })}
                    filterable
                    filterLabel="Filter tags"
                    emptyLabel="No matching tags"
                  />
                </span>
                {extraFilter && (
                  <>
                    <span className="hp-toolbar__filter-label">Type</span>
                    <div className="sy-filterbar-popup__extra">{extraFilter}</div>
                  </>
                )}
                {filters.project !== 'semua' && (
                  <button
                    type="button"
                    className="hp-toolbar__clear"
                    onClick={onClearProject}
                    disabled={disabled}
                  >
                    Clear tag filter
                  </button>
                )}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>

      <div className="sy-filterbar__desktop">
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
            Tag
          </label>
          <SySelect
            id="filter-project"
            value={filters.project}
            options={projectOptions}
            disabled={disabled}
            hug
            onChange={(project) => onChange({ ...filters, project })}
            filterable
            filterLabel="Filter tags"
            emptyLabel="No matching tags"
          />
        </span>

        {filters.project !== 'semua' && (
          <button
            type="button"
            className="filter-clear"
            onClick={onClearProject}
            disabled={disabled}
          >
            Clear tag filter
          </button>
        )}
        {extraFilter}
      </div>

      {trailing}
    </div>
  );
}
