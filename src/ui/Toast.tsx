import { useEffect, useState } from 'react';

export interface ToastMessage {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

/** Satu toast bawah; hover/fokus menjeda timer, dan aksi Urungkan tetap tersedia di riwayat. */
export function Toast({ toast, onDismiss }: ToastProps) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!toast || paused) return;
    const timer = window.setTimeout(() => onDismiss(), 8000);
    return () => window.clearTimeout(timer);
  }, [toast, paused, onDismiss]);

  if (!toast) return null;

  return (
    <div
      className="app-toast"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span>{toast.message}</span>
      {toast.actionLabel && toast.onAction && (
        <button type="button" className="app-toast-action" onClick={toast.onAction}>
          {toast.actionLabel}
        </button>
      )}
    </div>
  );
}
