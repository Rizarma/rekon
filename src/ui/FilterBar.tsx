import { formatMonthLabel } from './format';
import type { FilterOptions, FilterState } from './filters';

export interface FilterBarProps {
  filters: FilterState;
  options: FilterOptions;
  disabled?: boolean;
  onChange: (next: FilterState) => void;
  onClearProject: () => void;
}

/** Tiga kontrol filter bersama: Bulan, Mata uang, dan Penanda proyek. */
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
    <div className="filter-bar" role="group" aria-label="Filter tampilan">
      <div className="filter-field filter-field-month">
        <label htmlFor="filter-month">Bulan</label>
        <div className="month-stepper">
          <button
            type="button"
            className="btn-ghost month-step"
            aria-label="Bulan lebih lama"
            disabled={disabled || !previousMonth}
            onClick={() => previousMonth && onChange({ ...filters, month: previousMonth })}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <select
            id="filter-month"
            value={filters.month ?? ''}
            disabled={disabled}
            onChange={(event) => onChange({ ...filters, month: event.target.value || null })}
          >
            {options.months.length === 0 && <option value="">Belum ada data</option>}
            {options.months.map((month) => (
              <option key={month} value={month}>
                {formatMonthLabel(month)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-ghost month-step"
            aria-label="Bulan lebih baru"
            disabled={disabled || !nextMonth}
            onClick={() => nextMonth && onChange({ ...filters, month: nextMonth })}
          >
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
      <div className="filter-field">
        <label htmlFor="filter-currency">Mata uang</label>
        <select
          id="filter-currency"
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
      </div>
      <div className="filter-field filter-field-project">
        <label htmlFor="filter-project">Penanda proyek</label>
        <select
          id="filter-project"
          value={filters.project}
          disabled={disabled}
          onChange={(event) => onChange({ ...filters, project: event.target.value })}
        >
          <option value="semua">Semua transaksi</option>
          <option value="tanpa">Tanpa penanda proyek</option>
          {options.projectTags.map((tag) => (
            <option key={tag} value={tag}>
              {tag}
            </option>
          ))}
        </select>
        {filters.project !== 'semua' && (
          <button
            type="button"
            className="btn-ghost filter-clear"
            onClick={onClearProject}
            disabled={disabled}
          >
            Hapus filter Penanda proyek
          </button>
        )}
      </div>
    </div>
  );
}
