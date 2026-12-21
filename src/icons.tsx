import type { ReactNode } from 'react';

function Svg({
  children,
  size = 18,
  strokeWidth = 1.8,
}: {
  children: ReactNode;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" width="26" height="26" fill="none">
        <path
          d="M8 22c3.5-8 7.8-11.2 15-12"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <circle cx="8" cy="22" r="2.7" fill="currentColor" />
        <path
          d="M17.5 21.5c3-1.2 5.6-3.6 7-6.6"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.65"
        />
        <circle cx="24.5" cy="15" r="2.3" stroke="currentColor" strokeWidth="2" />
      </svg>
    </span>
  );
}

export function UploadIcon() {
  return (
    <Svg size={20}>
      <path d="M12 16V5" />
      <path d="m7.5 9.5 4.5-4.5 4.5 4.5" />
      <path d="M5 19h14" />
    </Svg>
  );
}

export function LockIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg size={size}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </Svg>
  );
}

export function CheckIcon({ size = 15 }: { size?: number }) {
  return (
    <Svg size={size} strokeWidth={2.2}>
      <path d="m5 12.5 4.3 4.3L19 7" />
    </Svg>
  );
}

export function WarningIcon({ size = 18 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M12 4.5 21 19.5H3L12 4.5Z" />
      <path d="M12 10v4.2" />
      <circle cx="12" cy="16.8" r="0.6" fill="currentColor" />
    </Svg>
  );
}

export function InfoIcon({ size = 14 }: { size?: number }) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5" />
      <circle cx="12" cy="7.8" r="0.7" fill="currentColor" />
    </Svg>
  );
}

export function FileIcon({ size = 20 }: { size?: number }) {
  return (
    <Svg size={size} strokeWidth={1.7}>
      <path d="M6.5 3.5h7l4 4v13h-11v-17Z" />
      <path d="M13.5 3.5v4h4" />
      <path d="M9.2 12h5.6M9.2 15.4h5.6" />
    </Svg>
  );
}

export function TrashIcon({ size = 16 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.8h5V7" />
      <path d="m6.8 7 .8 12h8.8l.8-12" />
    </Svg>
  );
}

export function ArchiveIcon({ size = 20 }: { size?: number }) {
  return (
    <Svg size={size} strokeWidth={1.7}>
      <rect x="4" y="5" width="16" height="4.2" rx="1.2" />
      <path d="M5.5 9.2V18a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V9.2" />
      <path d="M9.6 13h4.8" />
    </Svg>
  );
}

export function ReceiptIcon({ size = 20 }: { size?: number }) {
  return (
    <Svg size={size} strokeWidth={1.7}>
      <path d="M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4v-17Z" />
      <path d="M9 8h6M9 11.5h6M9 15h3.5" />
    </Svg>
  );
}
