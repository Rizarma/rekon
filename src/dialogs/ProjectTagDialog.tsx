import { useRef, useState } from 'react';

import type { CanonicalEvent } from '../analysis/events';
import { normalizeProjectTagName } from '../analysis/categories';
import { useModalDialog } from '../dialog';
import { formatUnsignedMoney } from '../model';
import { formatDisplayDate } from '../ui/format';

export interface ProjectTagDialogProps {
  open: boolean;
  event: CanonicalEvent;
  currentTag?: string;
  allTags: string[];
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onSave: (tagName: string | null) => void;
}

/** Project tag dialog: choose or create a tag for one transaction. */
export function ProjectTagDialog({
  open,
  event,
  currentTag,
  allTags,
  busy = false,
  error,
  onCancel,
  onSave,
}: ProjectTagDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const [selected, setSelected] = useState(currentTag ?? '');
  const [newTag, setNewTag] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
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

  const submit = (): void => {
    setLocalError(null);
    setHint(null);
    const typed = normalizeProjectTagName(newTag);
    if (typed) {
      const existing = allTags.find((tag) => tag.toUpperCase() === typed.toUpperCase());
      if (existing) {
        setSelected(existing);
        setNewTag('');
        setHint('This project tag already exists.');
        return;
      }
      onSave(typed);
      return;
    }
    onSave(selected || null);
  };

  const onNewTagChange = (value: string): void => {
    setNewTag(value);
    setLocalError(null);
    setHint(null);
    if (value.trim()) setSelected('');
  };

  return (
    <dialog
      ref={dialogRef}
      className="dialog project-tag-dialog sy-dialog"
      aria-labelledby="project-tag-dialog-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="project-tag-dialog-title">
        Project tag
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          {formatDisplayDate(event.date)} · {event.description || 'No description'} ·{' '}
          {formatUnsignedMoney(event.amount)}
        </p>
        <p>
          Optional. Add a tag to filter costs tied to a specific job. Project tags are separate from
          Category and apply only to this transaction.
        </p>
        <fieldset className="project-tag-fieldset">
          <legend className="sr-only">Project tag</legend>
          <label className="category-option">
            <input
              type="radio"
              name="project-tag-choice"
              checked={!newTag.trim() && selected === ''}
              disabled={busy}
              onChange={() => {
                setSelected('');
                setNewTag('');
                setHint(null);
                setLocalError(null);
              }}
            />
            <span>No project tag</span>
          </label>
          {allTags.map((tag) => (
            <label className="category-option" key={tag}>
              <input
                type="radio"
                name="project-tag-choice"
                checked={!newTag.trim() && selected === tag}
                disabled={busy}
                onChange={() => {
                  setSelected(tag);
                  setNewTag('');
                  setHint(null);
                  setLocalError(null);
                }}
              />
              <span>{tag}</span>
            </label>
          ))}
        </fieldset>
        <label className="form-field" htmlFor="new-project-tag">
          <span>Create a new tag</span>
          <input
            id="new-project-tag"
            type="text"
            value={newTag}
            maxLength={32}
            autoComplete="off"
            placeholder="Enter a tag name"
            disabled={busy}
            onChange={(event) => onNewTagChange(event.target.value)}
          />
        </label>
        {hint && <p className="dialog-note">{hint}</p>}
      </div>
      <div className="dialog-slot" role={localError || error ? 'alert' : undefined}>
        {(localError || error) && <p className="dialog-error-text">{localError ?? error}</p>}
      </div>
      <div className="dialog-actions">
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
          className="sy-btn sy-btn--primary dialog-btn"
          onClick={() => {
            if (!newTag.trim() && selected === '' && !currentTag) {
              setLocalError('Enter a project tag name.');
              return;
            }
            submit();
          }}
          disabled={busy}
        >
          {busy ? (
            <>
              <span className="spinner spinner-xs" aria-hidden="true" /> Saving...
            </>
          ) : (
            'Save tag'
          )}
        </button>
      </div>
    </dialog>
  );
}
