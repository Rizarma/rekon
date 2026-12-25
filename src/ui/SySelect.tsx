import { Select } from '@base-ui/react/select';
import { Check } from 'lucide-react';

export interface SySelectOption {
  value: string;
  label: string;
}

export interface SySelectProps {
  id: string;
  value: string;
  options: readonly SySelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Extra classes for the trigger, e.g. "hp-month-nav__select" or "is-filtered". */
  className?: string;
  /** Sizes the trigger to its option labels so it hugs content without shifting when the value changes. */
  hug?: boolean;
  ariaLabel?: string;
  /** Enables the in-popup filter only when the list has more than 10 options. */
  filterable?: boolean;
  filterLabel?: string;
  emptyLabel?: string;
}

const FILTER_THRESHOLD = 10;

/**
 * Sinyal select: styled trigger + Base UI listbox popup in the Sinyal v2 surface tokens.
 * Keyboard, typeahead, focus return and ARIA wiring come from Base UI's select primitive.
 */
export function SySelect({
  id,
  value,
  options,
  onChange,
  disabled = false,
  className,
  hug = false,
  ariaLabel,
  filterable = false,
  filterLabel = 'Filter options',
  emptyLabel = 'No matching options',
}: SySelectProps) {
  const items = options.map((option) => ({ value: option.value, label: option.label }));
  const showFilter = filterable && items.length > FILTER_THRESHOLD;

  const triggerClass = [
    'sy-select',
    hug ? 'sy-select--hug' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const select = (
    <Select.Root
      items={items}
      value={value}
      onValueChange={(next) => {
        if (typeof next === 'string') onChange(next);
      }}
      disabled={disabled}
    >
      <Select.Trigger id={id} className={triggerClass} aria-label={ariaLabel}>
        <Select.Value className="sy-select-value" />
        {hug ? (
          <span className="sy-select-sizer" aria-hidden="true">
            {items.map((item) => (
              <span key={item.value}>{item.label}</span>
            ))}
          </span>
        ) : null}
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          sideOffset={4}
          alignItemWithTrigger={false}
          collisionPadding={8}
          className="sy-select-positioner"
        >
          <Select.Popup className="sy-select-popup">
            {showFilter ? (
              <>
                <Select.Input
                  className="sy-select-filter"
                  aria-label={filterLabel}
                  placeholder={filterLabel}
                />
                <Select.Empty className="sy-select-empty">{emptyLabel}</Select.Empty>
              </>
            ) : null}
            <Select.List className="sy-select-list">
              {items.map((item) => (
                <Select.Item
                  key={item.value}
                  value={item.value}
                  label={item.label}
                  className="sy-select-item"
                >
                  <Select.ItemText className="sy-select-item-text">{item.label}</Select.ItemText>
                  <Select.ItemIndicator className="sy-select-item-indicator">
                    <Check size={14} strokeWidth={2.25} aria-hidden="true" />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );

  return showFilter ? <Select.FilterProvider>{select}</Select.FilterProvider> : select;
}
