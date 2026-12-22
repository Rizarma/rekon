import { useRef, useState } from 'react';

import {
  BUILT_IN_CATEGORIES,
  type CategoryResolution,
  type CategorySource,
} from '../analysis/categories';
import type { CanonicalEvent } from '../analysis/events';
import { useModalDialog } from '../dialog';
import { formatUnsignedMoney } from '../model';
import { categoryLabel, categorySourceLabel } from '../ui/categories';
import { formatDisplayDate } from '../ui/format';

export interface CategoryDialogProps {
  open: boolean;
  event: CanonicalEvent;
  resolution: CategoryResolution;
  merchantLabel: string | null;
  hasCorrection: boolean;
  otherAffectedCount: number;
  busy?: boolean;
  busyAction?: 'correction' | 'merchant' | 'remove';
  error?: string | null;
  onCancel: () => void;
  onSaveCorrection: (categoryId: string) => void;
  onSaveMerchantRule: (categoryId: string) => void;
  onRemoveCorrection: () => void;
}

const PRIORITY_SOURCES: { id: CategorySource; label: string }[] = [
  { id: 'correction', label: 'Transaction correction' },
  { id: 'merchant-rule', label: 'Merchant rule' },
  { id: 'default', label: 'Default' },
];

/** Change category dialog with the priority chain and two separate save actions. */
export function CategoryDialog({
  open,
  event,
  resolution,
  merchantLabel,
  hasCorrection,
  otherAffectedCount,
  busy = false,
  busyAction,
  error,
  onCancel,
  onSaveCorrection,
  onSaveMerchantRule,
  onRemoveCorrection,
}: CategoryDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const [selected, setSelected] = useState(resolution.categoryId);
  const {
    dialogRef,
    onCancel: handleCancel,
    onClick,
  } = useModalDialog({
    open,
    busy,
    onRequestClose: onCancel,
    initialFocusRef: cancelRef,
  });

  return (
    <dialog
      ref={dialogRef}
      className="dialog category-dialog sy-dialog"
      aria-labelledby="category-dialog-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="category-dialog-title">
        Change category
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          {formatDisplayDate(event.date)} · {merchantLabel ?? 'Unnamed merchant'} ·{' '}
          {formatUnsignedMoney(event.amount)}
        </p>
        <p className="category-dialog-source">
          Category source: <strong>{categorySourceLabel(resolution.source)}</strong>
        </p>
        <div className="priority-strip" aria-label="Category priority">
          {PRIORITY_SOURCES.map((source, index) => (
            <span className="priority-item" key={source.id}>
              <span
                className={`priority-chip${resolution.source === source.id ? ' is-active' : ''}`}
                aria-current={resolution.source === source.id ? 'true' : undefined}
              >
                {source.label}
              </span>
              {index < PRIORITY_SOURCES.length - 1 && (
                <span className="priority-arrow" aria-hidden="true">
                  →
                </span>
              )}
            </span>
          ))}
        </div>
        <fieldset className="category-fieldset">
          <legend>Choose a category</legend>
          <div className="category-options">
            {BUILT_IN_CATEGORIES.map((category) => (
              <label className="category-option" key={category.id}>
                <input
                  type="radio"
                  name="category-choice"
                  value={category.id}
                  checked={selected === category.id}
                  disabled={busy}
                  onChange={() => setSelected(category.id)}
                />
                <span>{categoryLabel(category.id, category.name)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {merchantLabel ? (
          <p className="category-rule-help">
            Use this Category for transactions from the same merchant. A correction on an individual
            transaction still takes priority.
          </p>
        ) : (
          <p className="category-rule-help">
            Merchant rules are unavailable because no merchant name could be read.
          </p>
        )}
        {merchantLabel && otherAffectedCount > 0 && (
          <p className="category-rule-count">
            Applies to {otherAffectedCount} other{' '}
            {otherAffectedCount === 1 ? 'transaction' : 'transactions'} from this merchant (all
            months) that do not have their own correction.
          </p>
        )}
        {merchantLabel && hasCorrection && (
          <p className="category-rule-count">
            The correction for this transaction will be removed so it follows the new rule.
          </p>
        )}
      </div>
      <div className="dialog-slot" role={error ? 'alert' : undefined}>
        {error && <p className="dialog-error-text">{error}</p>}
      </div>
      <div className="dialog-actions category-dialog-actions">
        <div className="dialog-actions-left">
          {hasCorrection && (
            <button
              type="button"
              className="sy-btn sy-btn--danger-quiet"
              onClick={onRemoveCorrection}
              disabled={busy}
            >
              {busy && busyAction === 'remove' ? (
                <>
                  <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
                </>
              ) : (
                'Remove transaction correction'
              )}
            </button>
          )}
        </div>
        <div className="dialog-actions-right">
          <button
            ref={cancelRef}
            type="button"
            className="sy-btn dialog-btn"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="sy-btn category-rule-save"
            onClick={() => onSaveMerchantRule(selected)}
            disabled={busy || !merchantLabel || !selected}
          >
            {busy && busyAction === 'merchant' ? (
              <>
                <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
              </>
            ) : (
              'Save merchant rule'
            )}
          </button>
          <button
            type="button"
            className="sy-btn sy-btn--primary dialog-btn"
            onClick={() => onSaveCorrection(selected)}
            disabled={busy || !selected}
          >
            {busy && busyAction === 'correction' ? (
              <>
                <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
              </>
            ) : (
              'Save for this transaction'
            )}
          </button>
        </div>
      </div>
    </dialog>
  );
}
