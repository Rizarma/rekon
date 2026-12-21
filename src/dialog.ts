import {
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  type SyntheticEvent,
} from 'react';

interface ModalDialogOptions {
  open: boolean;
  busy?: boolean;
  onRequestClose: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Mengelola <dialog> native: showModal saat terbuka, Esc dan klik backdrop
 * menjadi batal (dicegah saat sibuk), serta mengembalikan fokus ke pemicu.
 */
export function useModalDialog({
  open,
  busy = false,
  onRequestClose,
  initialFocusRef,
}: ModalDialogOptions) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onRequestCloseRef = useRef(onRequestClose);
  const busyRef = useRef(busy);

  useEffect(() => {
    onRequestCloseRef.current = onRequestClose;
    busyRef.current = busy;
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        const active = document.activeElement;
        previousFocusRef.current = active instanceof HTMLElement ? active : null;
        dialog.showModal();
      }
      const target =
        initialFocusRef?.current ?? dialog.querySelector<HTMLElement>('[data-autofocus]');
      target?.focus();
      return;
    }
    if (dialog.open) dialog.close();
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (previous && previous.isConnected) previous.focus();
  }, [open, initialFocusRef]);

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    if (!busyRef.current) onRequestCloseRef.current();
  };

  const onClick = (event: ReactMouseEvent<HTMLDialogElement>): void => {
    if (event.target === event.currentTarget && !busyRef.current) onRequestCloseRef.current();
  };

  return { dialogRef, onCancel, onClick };
}
