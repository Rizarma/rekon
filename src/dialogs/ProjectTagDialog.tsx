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

/** Dialog Penanda proyek: pilih/tambah nama tag untuk satu transaksi. */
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
        setHint('Penanda proyek ini sudah ada.');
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
      className="dialog project-tag-dialog"
      aria-labelledby="project-tag-dialog-title"
      onCancel={handleCancel}
      onClick={onClick}
    >
      <h2 className="dialog-title" id="project-tag-dialog-title">
        Penanda proyek
      </h2>
      <div className="dialog-body">
        <p className="dialog-subject">
          {formatDisplayDate(event.date)} · {event.description || 'Tanpa keterangan'} ·{' '}
          {formatUnsignedMoney(event.amount)}
        </p>
        <p>
          Opsional. Tambahkan penanda untuk menyaring biaya yang terkait dengan pekerjaan tertentu.
          Penanda proyek terpisah dari Kategori dan hanya berlaku untuk transaksi ini.
        </p>
        <fieldset className="project-tag-fieldset">
          <legend className="sr-only">Penanda proyek</legend>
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
            <span>Tanpa penanda proyek</span>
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
          <span>Buat penanda baru</span>
          <input
            id="new-project-tag"
            type="text"
            value={newTag}
            maxLength={32}
            autoComplete="off"
            placeholder="Masukkan nama penanda"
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
          className="btn-ghost dialog-btn"
          onClick={onCancel}
          disabled={busy}
        >
          Batal
        </button>
        <button
          type="button"
          className="btn-primary dialog-btn"
          onClick={() => {
            if (!newTag.trim() && selected === '' && !currentTag) {
              setLocalError('Nama penanda proyek wajib diisi.');
              return;
            }
            submit();
          }}
          disabled={busy}
        >
          {busy ? (
            <>
              <span className="spinner spinner-xs spinner-light" aria-hidden="true" /> Menyimpan...
            </>
          ) : (
            'Simpan penanda'
          )}
        </button>
      </div>
    </dialog>
  );
}
